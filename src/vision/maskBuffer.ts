export class MaskBuffer {
  private buffer = new Float32Array(0)
  private _width = 0
  private _height = 0
  private initialized = false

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

  reset(): void {
    this.initialized = false
    this.buffer.fill(0)
  }
}
