export function clientToCanvasPoint(clientX: number, clientY: number, rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>, width: number, height: number) {
  return { x: ((clientX - rect.left) / (rect.width || 1)) * width, y: ((clientY - rect.top) / (rect.height || 1)) * height };
}
