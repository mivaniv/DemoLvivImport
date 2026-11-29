<?php
// API адмінки менеджерів (сторінка /admin/ сайту): лички, приховування, тексти й фото товарів.
// Правки лежать окремо від каталогу 1С (api/data/admin/overrides.json) і накладаються на нього
// і тут, одразу після «Зберегти», і щоранку в кроні (lib/catalog.php) — тож 1С їх не затирає.
//
// Лише POST з власного сайту (Origin), вхід — PHP-сесія (cookie HttpOnly, SameSite=Strict).
// Користувачі — api/data/admin/users.json (паролі — password_hash). Першого власника створює
// код налаштування: його хеш у config.php пише заливка з GitHub Secret ADMIN_SETUP_CODE.
// Сумісно з PHP 7.4+.

declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Robots-Tag: noindex, nofollow');

define('ROOT', dirname(__DIR__));
const DATA_DIR = __DIR__ . '/data';
require __DIR__ . '/lib/catalog.php';

const MAX_BODY = 2000000;
const MEDIA_DIR = ROOT . '/media/products';
const MEDIA_URL = '/media/products/';
const SESSION_TTL = 12 * 3600;
const LOGIN_LIMIT = 5;      // невдалих спроб входу
const LOGIN_WINDOW = 900;   // за 15 хвилин з однієї IP-адреси
const LOCK_WAIT_SEC = 5;    // скільки чекати, якщо саме працює крон
const HISTORY_MAX_BYTES = 5 * 1024 * 1024;
const ROLES = ['owner', 'manager'];
const LOGIN_RE = '/^[a-z0-9._-]{3,32}$/D';
const MEDIA_RE = '#^/media/products/[a-z0-9-]+\.jpg$#D';

function reply(int $code, array $body): void
{
    http_response_code($code);
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function fail(string $message, int $code = 400): void
{
    reply($code, ['ok' => false, 'message' => $message]);
}

function ulen(string $s): int
{
    return function_exists('mb_strlen') ? mb_strlen($s, 'UTF-8') : (int) preg_match_all('/./us', $s);
}

function host(): string
{
    return strtolower(preg_replace('/:\d+$/', '', (string) ($_SERVER['HTTP_HOST'] ?? '')));
}

function is_https(): bool
{
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || strtolower((string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https'
        || (string) ($_SERVER['SERVER_PORT'] ?? '') === '443';
}

// ---------- запит ----------

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    fail('Method not allowed', 405);
}
$origin = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');
if ($origin === '' || strtolower((string) parse_url($origin, PHP_URL_HOST)) !== host()) {
    fail('Forbidden', 403);
}

$config = @include __DIR__ . '/config.php';
$config = is_array($config) ? $config : [];
$site = (string) ($config['site'] ?? ('https://' . host()));

$multipart = stripos((string) ($_SERVER['CONTENT_TYPE'] ?? ''), 'multipart/form-data') === 0;
if ($multipart) {
    $in = $_POST;
} else {
    $raw = (string) file_get_contents('php://input', false, null, 0, MAX_BODY + 1);
    $in = strlen($raw) > MAX_BODY ? null : json_decode($raw, true);
    if (!is_array($in)) {
        fail('Некоректний запит');
    }
}
$action = is_string($in['action'] ?? null) ? $in['action'] : '';

// ---------- сесія ----------

ini_set('session.use_strict_mode', '1');
ini_set('session.use_only_cookies', '1');
ini_set('session.gc_maxlifetime', (string) SESSION_TTL);
session_save_path(admin_dir('sessions'));
session_name('li_admin');
session_set_cookie_params(['lifetime' => 0, 'path' => '/api/', 'secure' => is_https(), 'httponly' => true, 'samesite' => 'Strict']);
session_start();

// ---------- користувачі ----------

function users(): array
{
    $data = read_json(ADMIN_DIR . '/users.json');
    return is_array($data['users'] ?? null) ? $data['users'] : [];
}

function save_users(array $users): void
{
    admin_dir();
    write_atomic(ADMIN_DIR . '/users.json', json_out(['users' => array_values($users)]) . "\n");
}

function find_user(array $users, string $login): ?int
{
    foreach ($users as $i => $u) {
        if (($u['login'] ?? '') === $login) {
            return $i;
        }
    }
    return null;
}

function public_user(array $u): array
{
    return ['login' => $u['login'], 'name' => $u['name'], 'role' => $u['role'], 'createdAt' => $u['createdAt'] ?? null, 'lastLoginAt' => $u['lastLoginAt'] ?? null];
}

function current_user(): ?array
{
    $login = $_SESSION['login'] ?? null;
    if (!is_string($login) || time() - (int) ($_SESSION['seen'] ?? 0) > SESSION_TTL) {
        return null;
    }
    $users = users();
    $i = find_user($users, $login);
    if ($i === null) {
        return null;
    }
    $_SESSION['seen'] = time();
    return $users[$i];
}

function require_user(?string $role = null): array
{
    $u = current_user();
    if ($u === null) {
        fail('Увійдіть знову', 401);
    }
    if ($role !== null && $u['role'] !== $role) {
        fail('Доступно лише власнику', 403);
    }
    return $u;
}

function sign_in(array $u): void
{
    session_regenerate_id(true);
    $_SESSION = ['login' => $u['login'], 'seen' => time()];
}

function valid_password(string $p): ?string
{
    if (ulen($p) < 8) {
        return 'Пароль — щонайменше 8 символів';
    }
    if (ulen($p) > 200) {
        return 'Задовгий пароль';
    }
    return null;
}

// Невдалі спроби входу з однієї IP-адреси
function attempts_file(): string
{
    return admin_dir('rate') . '/' . hash('sha256', 'login|' . ($_SERVER['REMOTE_ADDR'] ?? '')) . '.json';
}

function login_attempts(): array
{
    $list = json_decode((string) @file_get_contents(attempts_file()), true);
    $now = time();
    return array_values(array_filter(is_array($list) ? $list : [], function ($t) use ($now) {
        return is_int($t) && $t > $now - LOGIN_WINDOW;
    }));
}

function login_blocked(): bool
{
    return count(login_attempts()) >= LOGIN_LIMIT;
}

function login_failed(): void
{
    $list = login_attempts();
    $list[] = time();
    @file_put_contents(attempts_file(), json_encode($list), LOCK_EX);
}

// ---------- історія ----------

function history_add(array $user, string $action, array $entry): void
{
    $file = admin_dir() . '/history.log';
    if (is_file($file) && filesize($file) > HISTORY_MAX_BYTES) {
        @rename($file, admin_dir() . '/history-' . date('Ymd-His') . '.log');
    }
    $line = json_encode(['time' => date('c'), 'login' => $user['login'], 'name' => $user['name'], 'action' => $action] + $entry, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    @file_put_contents($file, $line . "\n", FILE_APPEND | LOCK_EX);
}

function history(int $limit): array
{
    $lines = @file(admin_dir() . '/history.log', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
    $out = [];
    foreach (array_reverse(array_slice($lines, -$limit)) as $l) {
        $row = json_decode($l, true);
        if (is_array($row)) {
            $out[] = $row;
        }
    }
    return $out;
}

// ---------- правки товару ----------

function str_or_null($v, int $max, string $what): ?string
{
    if ($v === null) {
        return null;
    }
    if (!is_string($v)) {
        fail("$what: некоректне значення");
    }
    $v = trim(str_replace("\r\n", "\n", $v));
    if (ulen($v) > $max) {
        fail("$what: не більше $max символів");
    }
    return $v;
}

// Приводить правку з адмінки до збереженого вигляду; null — правок немає
function normalize_override(array $in, array $product, array $base): ?array
{
    $o = [];

    $name = str_or_null($in['name'] ?? null, 300, 'Назва');
    if ($name !== null && $name !== $product['name']) {
        if (ulen($name) < 2) {
            fail('Назва: щонайменше 2 символи');
        }
        $o['name'] = $name;
    }
    $description = str_or_null($in['description'] ?? null, 10000, 'Опис');
    if ($description !== null && $description !== (string) ($product['description'] ?? '')) {
        $o['description'] = $description;
    }
    $weight = str_or_null($in['netWeight'] ?? null, 50, 'Вага');
    if ($weight !== null && $weight !== (string) ($product['netWeight'] ?? '')) {
        $o['netWeight'] = $weight;
    }

    $flags = [];
    foreach (['sale', 'new', 'popular'] as $k) {
        $v = $in['flags'][$k] ?? null;
        if ($v !== null && !is_bool($v)) {
            fail('Некоректна позначка');
        }
        if ($v !== null) {
            $flags[$k] = $v;
        }
    }
    if ($flags) {
        $o['flags'] = $flags;
    }

    $label = $in['label'] ?? null;
    if (is_array($label)) {
        $text = str_or_null($label['text'] ?? '', 20, 'Личка');
        $color = $label['color'] ?? 'red';
        if (!in_array($color, LABEL_COLORS, true)) {
            fail('Личка: невідомий колір');
        }
        if ($text !== null && $text !== '') {
            $o['label'] = ['text' => $text, 'color' => $color];
        }
    }

    if (($in['hidden'] ?? false) === true) {
        $o['hidden'] = true;
        $target = $in['replacedBy'] ?? null;
        if ($target !== null && $target !== '') {
            if (!is_string($target) || $target === $product['slug'] || !in_array($target, array_column($base['products'], 'slug'), true)) {
                fail('Товар-заміну не знайдено');
            }
            $o['replacedBy'] = $target;
        }
    }

    $images = $in['images'] ?? null;
    if ($images !== null) {
        if (!is_array($images) || count($images) > 10) {
            fail('Фото: не більше 10');
        }
        $own = array_column($product['images'] ?? [], 'url');
        $list = [];
        foreach ($images as $url) {
            $ok = is_string($url) && (in_array($url, $own, true) || (preg_match(MEDIA_RE, $url) && is_file(ROOT . $url)));
            if (!$ok) {
                fail('Фото не знайдено — завантажте його ще раз');
            }
            $list[] = $url;
        }
        $list = array_values(array_unique($list));
        if ($list !== $own) {
            $o['images'] = $list;
        }
    }
    return $o ?: null;
}

// Короткий опис змін для історії
function describe_changes(?array $old, ?array $new): array
{
    $old = $old ?? [];
    $new = $new ?? [];
    $out = [];
    $flagName = ['sale' => 'Акція', 'new' => 'Новинка', 'popular' => 'Хіт'];
    $yn = function ($v): string {
        return $v === true ? 'так' : ($v === false ? 'ні' : 'як у 1С');
    };
    if (($old['hidden'] ?? false) !== ($new['hidden'] ?? false)) {
        $out[] = !empty($new['hidden']) ? 'сховано з сайту' . (isset($new['replacedBy']) ? " (заміна: {$new['replacedBy']})" : '') : 'знову показано';
    } elseif (($old['replacedBy'] ?? null) !== ($new['replacedBy'] ?? null)) {
        $out[] = 'заміна: ' . ($new['replacedBy'] ?? '—');
    }
    foreach ($flagName as $k => $title) {
        if (($old['flags'][$k] ?? null) !== ($new['flags'][$k] ?? null)) {
            $out[] = "$title: " . $yn($new['flags'][$k] ?? null);
        }
    }
    if (($old['label'] ?? null) !== ($new['label'] ?? null)) {
        $out[] = isset($new['label']) ? "личка «{$new['label']['text']}»" : 'личку прибрано';
    }
    foreach (['name' => 'назва', 'description' => 'опис', 'netWeight' => 'вага'] as $k => $title) {
        if (($old[$k] ?? null) !== ($new[$k] ?? null)) {
            $out[] = isset($new[$k]) ? "$title змінена" : "$title — як у 1С";
        }
    }
    if (($old['images'] ?? null) !== ($new['images'] ?? null)) {
        $out[] = isset($new['images']) ? 'фото: ' . count($new['images']) . ' шт.' : 'фото — як у 1С';
    }
    return $out;
}

function plural_products(int $n): string
{
    $d = $n % 10;
    $dd = $n % 100;
    if ($d === 1 && $dd !== 11) {
        return 'товар';
    }
    return ($d >= 2 && $d <= 4 && ($dd < 12 || $dd > 14)) ? 'товари' : 'товарів';
}

// Завантажені фото, на які більше не посилається жодна правка
function remove_unused_media(array $urls, array $overrides): void
{
    $used = [];
    foreach ($overrides as $o) {
        foreach ($o['images'] ?? [] as $u) {
            $used[$u] = true;
        }
    }
    foreach ($urls as $u) {
        if (!isset($used[$u]) && preg_match(MEDIA_RE, $u)) {
            @unlink(ROOT . $u);
        }
    }
}

function product_by_id(array $base, string $externalId): array
{
    foreach ($base['products'] ?? [] as $p) {
        if (($p['externalId'] ?? null) === $externalId) {
            return $p;
        }
    }
    fail('Товар не знайдено — можливо, його вже немає в 1С', 404);
    return [];
}

function lock_or_fail()
{
    $lock = catalog_lock(LOCK_WAIT_SEC);
    if ($lock === null) {
        fail('Саме йде щоденне оновлення каталогу з 1С. Спробуйте за хвилину — зміни не втрачено, натисніть «Зберегти» ще раз.', 409);
    }
    return $lock;
}

// ---------- дії ----------

switch ($action) {
    case 'me':
        $u = current_user();
        $setupNeeded = !users();
        reply(200, ['ok' => true, 'user' => $u ? public_user($u) : null, 'setupNeeded' => $setupNeeded, 'setupAvailable' => $setupNeeded && !empty($config['adminSetup'])]);

    case 'setup':
        if (users()) {
            fail('Адмінку вже налаштовано — увійдіть', 409);
        }
        if (login_blocked()) {
            fail('Забагато спроб. Спробуйте за 15 хвилин.', 429);
        }
        $expected = (string) ($config['adminSetup'] ?? '');
        $code = is_string($in['code'] ?? null) ? trim($in['code']) : '';
        if ($expected === '' || $code === '' || !hash_equals($expected, hash('sha256', $code))) {
            login_failed();
            fail('Невірний код налаштування', 403);
        }
        $login = strtolower(trim((string) ($in['login'] ?? '')));
        $name = trim((string) ($in['name'] ?? ''));
        $password = (string) ($in['password'] ?? '');
        if (!preg_match(LOGIN_RE, $login)) {
            fail('Логін: 3–32 символи, латинські літери, цифри, крапка, дефіс');
        }
        if (ulen($name) < 2 || ulen($name) > 80) {
            fail("Вкажіть ім'я");
        }
        if (($err = valid_password($password)) !== null) {
            fail($err);
        }
        $u = ['login' => $login, 'name' => $name, 'role' => 'owner', 'hash' => password_hash($password, PASSWORD_DEFAULT), 'createdAt' => date('c'), 'lastLoginAt' => date('c')];
        save_users([$u]);
        sign_in($u);
        history_add($u, 'user', ['changes' => ['створено власника адмінки']]);
        reply(200, ['ok' => true, 'user' => public_user($u)]);

    case 'login':
        if (login_blocked()) {
            fail('Забагато невдалих спроб. Спробуйте за 15 хвилин.', 429);
        }
        $login = strtolower(trim((string) ($in['login'] ?? '')));
        $password = (string) ($in['password'] ?? '');
        $users = users();
        $i = find_user($users, $login);
        // однаковий час відповіді для наявного й неіснуючого логіна
        $hash = $i !== null ? (string) $users[$i]['hash'] : '$2y$10$2Vw/4/L8QKK/3/wKsnUGmuBwZTlNJP2XidHufaeXKcOnfCYOWwxJa';
        if (!password_verify($password, $hash) || $i === null) {
            login_failed();
            fail('Невірний логін або пароль', 401);
        }
        if (password_needs_rehash($hash, PASSWORD_DEFAULT)) {
            $users[$i]['hash'] = password_hash($password, PASSWORD_DEFAULT);
        }
        $users[$i]['lastLoginAt'] = date('c');
        save_users($users);
        sign_in($users[$i]);
        reply(200, ['ok' => true, 'user' => public_user($users[$i])]);

    case 'logout':
        $_SESSION = [];
        session_destroy();
        reply(200, ['ok' => true]);

    case 'list':
        require_user();
        $base = read_base();
        if ($base === null) {
            fail('Каталог ще не зібрано', 503);
        }
        reply(200, ['ok' => true, 'catalog' => $base, 'overrides' => (object) read_overrides(), 'sources' => (object) (read_json(PRODUCT_SOURCES) ?? [])]);

    case 'save':
        $user = require_user();
        $externalId = is_string($in['externalId'] ?? null) ? $in['externalId'] : '';
        $patch = $in['override'] ?? null;
        if ($externalId === '' || !is_array($patch)) {
            fail('Некоректний запит');
        }
        $lock = lock_or_fail();
        $base = read_base();
        if ($base === null) {
            fail('Каталог ще не зібрано', 503);
        }
        if (!is_file(BASE_CATALOG)) {
            write_atomic(BASE_CATALOG, json_out($base)); // до першого запуску нового крона
        }
        $product = product_by_id($base, $externalId);
        $new = normalize_override($patch, $product, $base);
        $overrides = read_overrides();
        $old = $overrides[$externalId] ?? null;
        if ($new === null) {
            unset($overrides[$externalId]);
        } else {
            $overrides[$externalId] = $new + ['updatedAt' => date('c'), 'updatedBy' => $user['login']];
        }
        $compareOld = $old;
        unset($compareOld['updatedAt'], $compareOld['updatedBy']);
        $changes = describe_changes($compareOld ?: null, $new);
        write_overrides($overrides);
        publish_catalog($base, $site);
        flock($lock, LOCK_UN);
        fclose($lock);
        remove_unused_media(array_diff($old['images'] ?? [], $new['images'] ?? []), $overrides);
        if ($changes) {
            history_add($user, 'product', ['externalId' => $externalId, 'sku' => $product['sku'] ?? '', 'product' => $new['name'] ?? $product['name'], 'changes' => $changes]);
        }
        reply(200, ['ok' => true, 'override' => $overrides[$externalId] ?? null, 'changes' => $changes]);

    case 'bulk':
        // Масова зміна вибраних товарів: позначки, личка, приховати/показати, «усе як у 1С».
        // Кожна правка проходить той самий normalize_override, що й поштучне «Зберегти».
        $user = require_user();
        $ids = $in['externalIds'] ?? null;
        $patch = $in['patch'] ?? null;
        if (!is_array($ids) || !$ids || count($ids) > 5000 || !is_array($patch) || !$patch) {
            fail('Некоректний запит');
        }
        $ids = array_values(array_unique(array_filter($ids, 'is_string')));
        $reset = ($patch['reset'] ?? false) === true;
        $flagPatch = $patch['flags'] ?? [];
        if (!is_array($flagPatch)) {
            fail('Некоректна позначка');
        }
        foreach ($flagPatch as $k => $v) {
            if (!in_array($k, ['sale', 'new', 'popular'], true) || ($v !== null && !is_bool($v))) {
                fail('Некоректна позначка');
            }
        }
        $hasLabel = array_key_exists('label', $patch);
        if ($hasLabel && $patch['label'] !== null && (!is_array($patch['label']) || trim((string) ($patch['label']['text'] ?? '')) === '')) {
            fail('Личка: вкажіть текст');
        }
        $hidden = $patch['hidden'] ?? null;
        if ($hidden !== null && !is_bool($hidden)) {
            fail('Некоректний запит');
        }
        if (!$reset && !$flagPatch && !$hasLabel && $hidden === null) {
            fail('Не вибрано, що змінити');
        }

        $lock = lock_or_fail();
        $base = read_base();
        if ($base === null) {
            fail('Каталог ще не зібрано', 503);
        }
        if (!is_file(BASE_CATALOG)) {
            write_atomic(BASE_CATALOG, json_out($base));
        }
        $byId = [];
        foreach ($base['products'] as $p) {
            $byId[$p['externalId'] ?? ''] = $p;
        }
        $slugs = array_flip(array_column($base['products'], 'slug'));
        foreach ($ids as $id) {
            if (!isset($byId[$id])) {
                fail('Частини вибраних товарів уже немає в 1С — оновіть сторінку', 404);
            }
        }
        $overrides = read_overrides();
        $freed = [];
        $result = [];
        $changed = 0;
        $skus = [];
        foreach ($ids as $id) {
            $product = $byId[$id];
            $old = $overrides[$id] ?? null;
            $cur = $old ?? [];
            unset($cur['updatedAt'], $cur['updatedBy']);
            if ($reset) {
                $next = [];
            } else {
                $next = $cur;
                foreach ($flagPatch as $k => $v) {
                    if ($v === null) {
                        unset($next['flags'][$k]);
                    } else {
                        $next['flags'][$k] = $v;
                    }
                }
                if ($hasLabel) {
                    if ($patch['label'] === null) {
                        unset($next['label']);
                    } else {
                        $next['label'] = $patch['label'];
                    }
                }
                if ($hidden === true) {
                    $next['hidden'] = true;
                } elseif ($hidden === false) {
                    unset($next['hidden'], $next['replacedBy']);
                }
                // заміна, якої вже немає в 1С, не має зривати всю масову зміну
                if (isset($next['replacedBy']) && !isset($slugs[$next['replacedBy']])) {
                    unset($next['replacedBy']);
                }
            }
            $new = normalize_override($next, $product, $base);
            if ($new === ($cur ?: null)) {
                $result[$id] = $old;
                continue;
            }
            $changed++;
            if (count($skus) < 10) {
                $skus[] = (string) ($product['sku'] ?? '');
            }
            $freed = array_merge($freed, array_diff($old['images'] ?? [], $new['images'] ?? []));
            if ($new === null) {
                unset($overrides[$id]);
            } else {
                $overrides[$id] = $new + ['updatedAt' => date('c'), 'updatedBy' => $user['login']];
            }
            $result[$id] = $overrides[$id] ?? null;
        }
        if ($changed > 0) {
            write_overrides($overrides);
            publish_catalog($base, $site);
        }
        flock($lock, LOCK_UN);
        fclose($lock);
        if ($changed > 0) {
            remove_unused_media(array_values(array_unique($freed)), $overrides);
            $flagName = ['sale' => 'Акція', 'new' => 'Новинка', 'popular' => 'Хіт'];
            $changes = [];
            if ($reset) {
                $changes[] = 'усе як у 1С';
            } else {
                foreach ($flagPatch as $k => $v) {
                    $changes[] = "{$flagName[$k]}: " . ($v === true ? 'так' : ($v === false ? 'ні' : 'як у 1С'));
                }
                if ($hasLabel) {
                    $changes[] = $patch['label'] === null ? 'личку прибрано' : 'личка «' . trim((string) $patch['label']['text']) . '»';
                }
                if ($hidden !== null) {
                    $changes[] = $hidden ? 'сховано з сайту' : 'знову показано';
                }
            }
            history_add($user, 'bulk', [
                'sku' => implode(', ', $skus) . ($changed > count($skus) ? ', …' : ''),
                'product' => "Масова зміна: $changed " . plural_products($changed),
                'changes' => $changes,
            ]);
        }
        reply(200, ['ok' => true, 'overrides' => (object) $result, 'changed' => $changed]);

    case 'upload':
        require_user();
        $externalId = is_string($in['externalId'] ?? null) ? $in['externalId'] : '';
        $file = $_FILES['file'] ?? null;
        if ($externalId === '' || !is_array($file) || ($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || !is_uploaded_file((string) $file['tmp_name'])) {
            fail(($file['error'] ?? 0) === UPLOAD_ERR_INI_SIZE ? 'Файл завеликий' : 'Файл не отримано');
        }
        if ((int) $file['size'] > MAX_IMAGE_BYTES) {
            fail('Фото до 10 МБ');
        }
        $info = @getimagesize((string) $file['tmp_name']);
        if ($info === false || !in_array($info[2], [IMAGETYPE_JPEG, IMAGETYPE_PNG, IMAGETYPE_GIF, IMAGETYPE_WEBP], true)) {
            fail('Це не фото (потрібно JPG, PNG або WebP)');
        }
        if (!function_exists('imagecreatefromstring')) {
            fail('На хостингу немає обробки зображень (GD)', 503);
        }
        $base = read_base() ?? ['products' => []];
        $product = product_by_id($base, $externalId);
        if (!is_dir(MEDIA_DIR) && !@mkdir(MEDIA_DIR, 0755, true)) {
            fail('Не вдалося створити теку для фото', 500);
        }
        $slug = strtolower(preg_replace('/[^A-Za-z0-9]+/', '-', (string) ($product['sku'] ?? 'product')));
        $name = trim($slug, '-') . '-' . bin2hex(random_bytes(4)) . '.jpg';
        if (!convert_photo((string) $file['tmp_name'], MEDIA_DIR . "/$name", true)) {
            @unlink(MEDIA_DIR . "/$name");
            fail('Не вдалося обробити фото');
        }
        reply(200, ['ok' => true, 'url' => MEDIA_URL . $name]);

    case 'history':
        require_user();
        reply(200, ['ok' => true, 'history' => history(300)]);

    case 'users':
        require_user('owner');
        reply(200, ['ok' => true, 'users' => array_map('public_user', users())]);

    case 'user-save':
        $me = require_user('owner');
        $login = strtolower(trim((string) ($in['login'] ?? '')));
        $name = trim((string) ($in['name'] ?? ''));
        $role = (string) ($in['role'] ?? 'manager');
        $password = (string) ($in['password'] ?? '');
        if (!preg_match(LOGIN_RE, $login)) {
            fail('Логін: 3–32 символи, латинські літери, цифри, крапка, дефіс');
        }
        if (ulen($name) < 2 || ulen($name) > 80) {
            fail("Вкажіть ім'я");
        }
        if (!in_array($role, ROLES, true)) {
            fail('Невідома роль');
        }
        $users = users();
        $i = find_user($users, $login);
        if ($i === null || $password !== '') {
            if (($err = valid_password($password)) !== null) {
                fail($err);
            }
        }
        if ($i === null) {
            $users[] = ['login' => $login, 'name' => $name, 'role' => $role, 'hash' => password_hash($password, PASSWORD_DEFAULT), 'createdAt' => date('c'), 'lastLoginAt' => null];
            $what = "додано користувача $login ($name)";
        } else {
            $owners = count(array_filter($users, function ($u) {
                return $u['role'] === 'owner';
            }));
            if ($users[$i]['role'] === 'owner' && $role !== 'owner' && $owners < 2) {
                fail('Має лишитися хоча б один власник');
            }
            $users[$i]['name'] = $name;
            $users[$i]['role'] = $role;
            if ($password !== '') {
                $users[$i]['hash'] = password_hash($password, PASSWORD_DEFAULT);
            }
            $what = "змінено користувача $login" . ($password !== '' ? ' (новий пароль)' : '');
        }
        save_users($users);
        history_add($me, 'user', ['changes' => [$what]]);
        reply(200, ['ok' => true, 'users' => array_map('public_user', users())]);

    case 'user-delete':
        $me = require_user('owner');
        $login = strtolower(trim((string) ($in['login'] ?? '')));
        if ($login === $me['login']) {
            fail('Себе видалити не можна');
        }
        $users = users();
        $i = find_user($users, $login);
        if ($i === null) {
            fail('Користувача не знайдено', 404);
        }
        array_splice($users, $i, 1);
        save_users($users);
        history_add($me, 'user', ['changes' => ["видалено користувача $login"]]);
        reply(200, ['ok' => true, 'users' => array_map('public_user', users())]);

    case 'password':
        $me = require_user();
        $current = (string) ($in['current'] ?? '');
        $password = (string) ($in['password'] ?? '');
        if (!password_verify($current, (string) $me['hash'])) {
            fail('Поточний пароль невірний', 403);
        }
        if (($err = valid_password($password)) !== null) {
            fail($err);
        }
        $users = users();
        $i = find_user($users, $me['login']);
        $users[$i]['hash'] = password_hash($password, PASSWORD_DEFAULT);
        save_users($users);
        sign_in($users[$i]);
        history_add($me, 'user', ['changes' => ['змінено свій пароль']]);
        reply(200, ['ok' => true]);

    default:
        fail('Невідома дія');
}
