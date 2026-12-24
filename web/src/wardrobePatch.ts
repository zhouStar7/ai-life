type Binding = {
  homeLayoutId?: string | null;
  homeRoomId?: string | null;
  homeFurnitureId?: string | null;
};

// A saved location may no longer exist. Only revalidate it when the user changes it.
export function wardrobePatch<T extends Binding>(previous: Binding, next: T) {
  const { homeLayoutId, homeRoomId, homeFurnitureId, ...fields } = next;
  const unchanged = previous.homeLayoutId === homeLayoutId
    && previous.homeRoomId === homeRoomId && previous.homeFurnitureId === homeFurnitureId;
  return { method: 'PATCH', body: JSON.stringify(unchanged ? fields : next) };
}
