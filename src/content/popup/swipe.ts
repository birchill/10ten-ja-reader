type HorizontalSwipeDirection = 'right' | 'left';

export function createHorizontalSwipeHandlers(
  onSwipe: (direction: HorizontalSwipeDirection) => void
) {
  // Minimum horizontal and maximum vertical travel in CSS pixels.
  const xMinThreshold = 50;
  const yMaxThreshold = 100;
  const allowedTime = 200;

  let start: { x: number; y: number; time: number } | undefined;

  return {
    onTouchStart(event: TouchEvent) {
      const touch = event.changedTouches[0];
      start = { x: touch.pageX, y: touch.pageY, time: performance.now() };
    },
    onTouchEnd(event: TouchEvent) {
      if (!start) {
        return;
      }

      const touch = event.changedTouches[0];
      const deltaX = touch.pageX - start.x;
      const deltaY = touch.pageY - start.y;
      const elapsedTime = performance.now() - start.time;
      start = undefined;

      if (
        elapsedTime <= allowedTime &&
        Math.abs(deltaX) >= xMinThreshold &&
        Math.abs(deltaY) <= yMaxThreshold
      ) {
        onSwipe(deltaX < 0 ? 'right' : 'left');
      }
    },
  };
}
