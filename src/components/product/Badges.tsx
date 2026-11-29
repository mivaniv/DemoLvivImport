import { LABEL_STYLES, type ProductLabel } from "@/lib/product-label";

// Позначки як на lvivimport.com: Top (популярні), New (новинки), Sale (акції) + власна личка з адмінки.
export function Badges({
  isPopular,
  isNew,
  isSale,
  label = null,
  className = "",
}: {
  isPopular: boolean;
  isNew: boolean;
  isSale: boolean;
  label?: ProductLabel | null;
  className?: string;
}) {
  if (!isPopular && !isNew && !isSale && !label) return null;
  return (
    <div className={`flex flex-wrap gap-1 ${className}`}>
      {label && <span className={`rounded-md px-2 py-0.5 text-[11px] font-bold uppercase ${LABEL_STYLES[label.color] ?? LABEL_STYLES.red}`}>{label.text}</span>}
      {isSale && <span className="rounded-md bg-red-600 px-2 py-0.5 text-[11px] font-bold uppercase text-white">Sale</span>}
      {isNew && <span className="rounded-md bg-emerald-600 px-2 py-0.5 text-[11px] font-bold uppercase text-white">New</span>}
      {isPopular && <span className="rounded-md bg-gold px-2 py-0.5 text-[11px] font-bold uppercase text-navy-900">Top</span>}
    </div>
  );
}
