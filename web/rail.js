// How far one ‹ › press moves the "On now" row (web/components/Rail.tsx, #280): as many whole
// tiles as fit, at least one, so a tile is never left half cut at the start. Pure.
/**
 * @param {number} width  the row's visible width
 * @param {number} tile   one tile's width (0 when unknown)
 * @param {number} gap    the gap between tiles
 */
export function stepOf(width, tile, gap) {
  if (!(tile > 0)) return Math.max(1, Math.round(width * 0.8));
  const per = tile + gap;
  return Math.max(1, Math.floor((width + gap) / per)) * per;
}
