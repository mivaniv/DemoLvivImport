<?php
// Спільне для крона (update-catalog.php) і адмінки (admin.php): публікація каталогу з правками менеджерів.
//
// api/data/catalog-base.json  — каталог рівно як з 1С (результат feed_to_catalog), без правок;
// api/data/admin/overrides.json — правки менеджерів, ключ — externalId товару (UUID з 1С);
// data/products.json, sitemap.xml — те, що бачать відвідувачі: base + правки (приховані товари прибрано).
//
// Перед include мають бути визначені ROOT (public_html) і DATA_DIR (api/data). Сумісно з PHP 7.4+.

declare(strict_types=1);

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const PHOTO_MAX_SIDE = 1500;
const PHOTO_QUALITY = 82;
const STATIC_PAGES = ['', '/catalog', '/promo', '/new-products', '/popular', '/brands', '/about', '/reviews', '/contacts',
    '/payment-and-delivery', '/exchange-and-return', '/terms-of-use', '/privacy-policy'];
const BASE_CATALOG = DATA_DIR . '/catalog-base.json';
const PRODUCT_SOURCES = DATA_DIR . '/product-sources.json'; // UUID товару іншої бази 1С → її назва (Interfood)
const ADMIN_DIR = DATA_DIR . '/admin';
const OVERRIDES_FILE = ADMIN_DIR . '/overrides.json';
const CATALOG_LOCK = DATA_DIR . '/update-catalog.lock';
const LABEL_COLORS = ['red', 'green', 'gold', 'navy'];

// ---------- файли ----------

function json_out($data): string
{
    return json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_LINE_TERMINATORS | JSON_THROW_ON_ERROR);
}

function read_json(string $path): ?array
{
    if (!is_file($path)) {
        return null;
    }
    $data = json_decode((string) file_get_contents($path), true);
    return is_array($data) ? $data : null;
}

// Тимчасовий файл → rename: відвідувач ніколи не отримає напівзаписаний файл.
// Ім'я тимчасового файлу з номером процесу — два записи одночасно не затруть одне одного.
function write_atomic(string $path, string $content): void
{
    if (!is_dir(dirname($path)) && !@mkdir(dirname($path), 0755, true)) {
        throw new RuntimeException('не вдалося створити теку ' . dirname($path));
    }
    $tmp = "$path." . getmypid() . '.tmp';
    if (@file_put_contents($tmp, $content) !== strlen($content) || !@rename($tmp, $path)) {
        @unlink($tmp);
        throw new RuntimeException("не вдалося записати $path");
    }
}

// Закрита тека з даними адмінки (користувачі, правки, історія, сесії)
function admin_dir(string $sub = ''): string
{
    $dir = ADMIN_DIR . ($sub !== '' ? "/$sub" : '');
    if (!is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    if (!is_file(ADMIN_DIR . '/.htaccess')) {
        @file_put_contents(ADMIN_DIR . '/.htaccess', "Require all denied\n");
    }
    return $dir;
}

// Той самий замок, що тримає крон на весь час оновлення. $waitSec = 0 — не чекати.
// Повертає дескриптор (тримати, доки не закінчено запис) або null, якщо зайнято.
function catalog_lock(float $waitSec)
{
    if (!is_dir(DATA_DIR)) {
        @mkdir(DATA_DIR, 0755, true);
    }
    $fp = @fopen(CATALOG_LOCK, 'c');
    if (!$fp) {
        return null;
    }
    $until = microtime(true) + $waitSec;
    do {
        if (flock($fp, LOCK_EX | LOCK_NB)) {
            return $fp;
        }
        usleep(200000);
    } while (microtime(true) < $until);
    fclose($fp);
    return null;
}

// ---------- правки ----------

function read_overrides(): array
{
    $data = read_json(OVERRIDES_FILE);
    return is_array($data['products'] ?? null) ? $data['products'] : [];
}

function write_overrides(array $products): void
{
    admin_dir();
    ksort($products);
    write_atomic(OVERRIDES_FILE, json_out(['products' => (object) $products]) . "\n");
}

// Каталог з 1С без правок. До першого запуску нового крона окремого файлу ще немає —
// тоді data/products.json і є чистим каталогом (правок до того бути не могло).
function read_base(): ?array
{
    return read_json(BASE_CATALOG) ?? read_json(ROOT . '/data/products.json');
}

// base + правки → каталог для відвідувачів
function apply_overrides(array $base, array $overrides): array
{
    $out = $base;
    $products = [];
    $hiddenSlugs = [];
    foreach ($base['products'] ?? [] as $p) {
        $o = $overrides[$p['externalId'] ?? ''] ?? null;
        if (!is_array($o)) {
            $products[] = $p;
            continue;
        }
        if (!empty($o['hidden'])) {
            $hiddenSlugs[$p['slug']] = is_string($o['replacedBy'] ?? null) ? $o['replacedBy'] : null;
            continue;
        }
        foreach (['name', 'description', 'netWeight'] as $key) {
            if (is_string($o[$key] ?? null)) {
                $p[$key] = $o[$key];
            }
        }
        foreach (['sale' => 'isSale', 'new' => 'isNew', 'popular' => 'isPopular'] as $key => $field) {
            if (is_bool($o['flags'][$key] ?? null)) {
                $p[$field] = $o['flags'][$key];
            }
        }
        if (is_array($o['images'] ?? null)) {
            $p['images'] = array_map(function ($url) {
                return ['url' => $url, 'alt' => ''];
            }, array_values(array_filter($o['images'], 'is_string')));
        }
        foreach ($p['images'] as $i => $img) {
            $p['images'][$i]['alt'] = $p['name'];
        }
        $label = $o['label'] ?? null;
        if (is_array($label) && is_string($label['text'] ?? null) && $label['text'] !== '') {
            $p['label'] = ['text' => $label['text'], 'color' => in_array($label['color'] ?? '', LABEL_COLORS, true) ? $label['color'] : 'red'];
        }
        $products[] = $p;
    }
    $out['products'] = $products;

    // Прихований товар із заміною: його адреса веде на товар-заміну (якщо той не прихований)
    $visible = array_flip(array_column($products, 'slug'));
    $redirects = [];
    foreach ($hiddenSlugs as $slug => $target) {
        if ($target !== null && isset($visible[$target])) {
            $redirects[$slug] = $target;
        }
    }
    if ($redirects) {
        $out['redirects'] = $redirects;
    }
    return $out;
}

// Записує data/products.json і sitemap.xml. Викликати, тримаючи catalog_lock.
function publish_catalog(array $base, string $site): array
{
    $public = apply_overrides($base, read_overrides());
    write_atomic(ROOT . '/data/products.json', json_out($public));
    write_atomic(ROOT . '/sitemap.xml', sitemap($public['products'], $site));
    return $public;
}

// Як src/lib/sitemap-xml.ts (статична збірка, адреси зі скісною рискою)
function sitemap(array $products, string $site): string
{
    $base = rtrim($site, '/');
    $esc = function (string $s): string {
        return str_replace(['&', '<'], ['&amp;', '&lt;'], $s);
    };
    $rows = [];
    foreach (STATIC_PAGES as $p) {
        $rows[] = '  <url><loc>' . $esc($base . $p . ($p !== '' ? '/' : '')) . '</loc><changefreq>weekly</changefreq><priority>' . ($p === '' ? '1.0' : '0.7') . '</priority></url>';
    }
    foreach ($products as $p) {
        $rows[] = '  <url><loc>' . $esc("$base/product/{$p['slug']}/") . '</loc><changefreq>daily</changefreq><priority>0.6</priority></url>';
    }
    return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n" . implode("\n", $rows) . "\n</urlset>\n";
}

// ---------- фото ----------

function valid_image(string $path): bool
{
    return is_file($path) && filesize($path) > 0 && @getimagesize($path) !== false;
}

// Як create-backup.php lvivimport.com (білий фон замість прозорого, JPEG), але зі зменшенням
// до PHOTO_MAX_SIDE і нормальною якістю. Без GD — копія оригіналу як є.
function convert_photo(string $source, string $target, bool $gd): bool
{
    if (filesize($source) > MAX_IMAGE_BYTES * 3) {
        return false;
    }
    if (!$gd) {
        return @copy($source, $target) && valid_image($target);
    }
    $image = @imagecreatefromstring((string) file_get_contents($source));
    if ($image === false) {
        return false;
    }
    $w = imagesx($image);
    $h = imagesy($image);
    $scale = min(1, PHOTO_MAX_SIDE / max($w, $h));
    $nw = max(1, (int) round($w * $scale));
    $nh = max(1, (int) round($h * $scale));
    $out = imagecreatetruecolor($nw, $nh);
    imagefill($out, 0, 0, imagecolorallocate($out, 255, 255, 255));
    imagealphablending($out, true);
    imagecopyresampled($out, $image, 0, 0, 0, 0, $nw, $nh, $w, $h);
    imagedestroy($image);
    imageinterlace($out, 1); // у PHP 7.4 параметр — int (strict_types не пропустить true)
    $ok = @imagejpeg($out, $target, PHOTO_QUALITY);
    imagedestroy($out);
    return $ok && valid_image($target);
}
