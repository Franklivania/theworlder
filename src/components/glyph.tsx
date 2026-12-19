import icons from "../data/icons.json";

const ICONS = icons as Record<string, { body: string }>;

/** An icon from our subset (game-icons CC BY 3.0, plus our traced landmarks). */
export function Glyph({ name, size = "1em", color, className, title }: { name: string; size?: string | number; color?: string; className?: string; title?: string }) {
  const ic = ICONS[name];
  if (!ic) return null;
  return (
    <svg
      viewBox="0 0 512 512"
      width={size}
      height={size}
      className={className}
      style={color ? { color } : undefined}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      dangerouslySetInnerHTML={{ __html: ic.body }}
    />
  );
}

export function Flag({ cc, className, wave = false }: { cc: string | null | undefined; className?: string; wave?: boolean }) {
  if (!cc) return null;
  return (
    <span className={`flag ${wave ? "flag--wave" : ""} ${className ?? ""}`}>
      <img src={`/flags/${cc}.svg`} alt="" decoding="async" onError={(e) => ((e.target as HTMLImageElement).style.visibility = "hidden")} />
    </span>
  );
}
