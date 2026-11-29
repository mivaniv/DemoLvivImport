// Власна личка товару (напр. «-20%», «Сезон») — її ставить менеджер в адмінці (/admin/),
// у data/products.json вона приходить полем label. Кольори ті самі, що знає api/lib/catalog.php.

export const LABEL_STYLES = {
  red: "bg-red-600 text-white",
  green: "bg-emerald-600 text-white",
  gold: "bg-gold text-navy-900",
  navy: "bg-navy-800 text-white",
} as const;

export type LabelColor = keyof typeof LABEL_STYLES;
export type ProductLabel = { text: string; color: LabelColor };

export const LABEL_COLOR_NAMES: Record<LabelColor, string> = {
  red: "Червона",
  green: "Зелена",
  gold: "Золота",
  navy: "Темно-синя",
};
