export interface SilhouetteBox {
  minX: number
  maxX: number
  minY: number
  maxY: number
  centerX: number
  centerY: number
}

export const FALLBACK_TORSO_BOX: SilhouetteBox = {
  minX: 0.34,
  maxX: 0.66,
  minY: 0.2,
  maxY: 0.96,
  centerX: 0.5,
  centerY: 0.58,
}

export class MaskBuffer {
  private buffer = new Float32Array(0)
  private _width = 0
  private _height = 0
  private initialized = false
  private smoothedBox: SilhouetteBox | null = null

  get width(): number {
    return this._width
  }

  get height(): number {
    return this._height
  }

  get data(): Float32Array {
    return this.buffer
  }

  get hasData(): boolean {
    return this.initialized && this.buffer.length > 0
  }

  update(rawMask: Float32Array, width: number, height: number, baseAlpha = 0.36): Float32Array {
    const size = width * height
    if (size === 0 || rawMask.length < size) {
      return this.buffer
    }

    if (this.buffer.length !== size || this._width !== width || this._height !== height) {
      this.buffer = new Float32Array(size)
      this._width = width
      this._height = height
      this.initialized = false
    }

    if (!this.initialized) {
      this.buffer.set(rawMask.subarray(0, size))
      this.initialized = true
      return this.buffer
    }

    const buf = this.buffer
    for (let i = 0; i < size; i++) {
      const prev = buf[i]
      const curr = rawMask[i]
      const diff = curr - prev
      const absDiff = diff < 0 ? -diff : diff
      const alpha =
        absDiff > 0.45
          ? Math.min(0.76, baseAlpha * 1.85)
          : absDiff < 0.18
            ? baseAlpha * 0.6
            : baseAlpha
      buf[i] = prev + diff * alpha
    }

    return buf
  }

  computeSilhouetteBox(stride = 4, threshold = 0.45): SilhouetteBox | null {
    if (!this.hasData || this._width === 0 || this._height === 0) {
      return this.smoothedBox
    }

    const w = this._width
    const h = this._height
    const buf = this.buffer

    let minPx = w
    let maxPx = -1
    let minPy = h
    let maxPy = -1
    let hits = 0

    for (let y = 0; y < h; y += stride) {
      const rowOffset = y * w
      for (let x = 0; x < w; x += stride) {
        if (buf[rowOffset + x] >= threshold) {
          hits += 1
          if (x < minPx) minPx = x
          if (x > maxPx) maxPx = x
          if (y < minPy) minPy = y
          if (y > maxPy) maxPy = y
        }
      }
    }

    if (hits < 8 || maxPx <= minPx || maxPy <= minPy) {
      return null
    }

    const rawMinX = Math.max(0, minPx / w)
    const rawMaxX = Math.min(1, (maxPx + stride) / w)
    const rawMinY = Math.max(0, minPy / h)
    const rawMaxY = Math.min(1, (maxPy + stride) / h)

    if (!this.smoothedBox) {
      this.smoothedBox = {
        minX: rawMinX,
        maxX: rawMaxX,
        minY: rawMinY,
        maxY: rawMaxY,
        centerX: (rawMinX + rawMaxX) * 0.5,
        centerY: (rawMinY + rawMaxY) * 0.5,
      }
      return { ...this.smoothedBox }
    }

    const lerp = 0.28
    const s = this.smoothedBox
    s.minX += (rawMinX - s.minX) * lerp
    s.maxX += (rawMaxX - s.maxX) * lerp
    s.minY += (rawMinY - s.minY) * lerp
    s.maxY += (rawMaxY - s.maxY) * lerp
    s.centerX = (s.minX + s.maxX) * 0.5
    s.centerY = (s.minY + s.maxY) * 0.5

    return { ...s }
  }

  reset(): void {
    this.initialized = false
    this.smoothedBox = null
    this.buffer.fill(0)
  }
}
