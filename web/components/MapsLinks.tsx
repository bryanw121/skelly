/** Directions to a place in Google Maps and Apple Maps, as a free-text destination. */
export function MapsLinks({ to }: { to: string }) {
  const dest = encodeURIComponent(to);
  return (
    <>
      <a class="src" href={`https://www.google.com/maps/dir/?api=1&destination=${dest}`} target="_blank" rel="noopener">Google Maps ↗</a>
      <a class="src" href={`https://maps.apple.com/directions?destination=${dest}&mode=driving`} target="_blank" rel="noopener">Apple Maps ↗</a>
    </>
  );
}
