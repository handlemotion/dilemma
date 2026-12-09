// three's FileLoader reports progress with ProgressEvent, which Node lacks.
if (typeof globalThis.ProgressEvent === 'undefined') {
  class ProgressEvent extends Event {
    readonly lengthComputable: boolean
    readonly loaded: number
    readonly total: number
    constructor(
      type: string,
      init: { lengthComputable?: boolean; loaded?: number; total?: number } = {},
    ) {
      super(type)
      this.lengthComputable = init.lengthComputable ?? false
      this.loaded = init.loaded ?? 0
      this.total = init.total ?? 0
    }
  }
  Object.assign(globalThis, { ProgressEvent })
}

// three's GLTFExporter reads its blobs back with FileReader, which Node lacks.
if (typeof globalThis.FileReader === 'undefined') {
  class FileReader {
    result: ArrayBuffer | null = null
    onloadend: (() => void) | null = null
    readAsArrayBuffer(blob: Blob): void {
      void blob.arrayBuffer().then((buffer) => {
        this.result = buffer
        this.onloadend?.()
      })
    }
  }
  Object.assign(globalThis, { FileReader })
}
