/** Profile photo, or the person's initials on a coloured circle when there is none. */
export function Avatar({ id, name, avatar, size = 32, className = '' }: {
  id: string; name: string; avatar: string | null; size?: number; className?: string;
}) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.38) };
  if (avatar) {
    return <img className={`avatar ${className}`} style={style} src={`/api/avatars/${id}?v=${encodeURIComponent(avatar)}`} alt="" width={size} height={size} />;
  }
  return <span className={`avatar ${className}`} style={style} aria-hidden="true">{initials(name)}</span>;
}

export function initials(name: string): string {
  const words = name.replace(/\(.*?\)/g, ' ').trim().split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase() || '?';
}
