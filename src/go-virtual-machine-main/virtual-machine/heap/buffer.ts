// Browsers provide SharedArrayBuffer only to cross-origin isolated pages. The
// single-threaded runtime shares its heap with nobody, so a plain buffer serves.
export const createBuffer = (bytes: number): SharedArrayBuffer =>
  typeof SharedArrayBuffer === 'undefined'
    ? (new ArrayBuffer(bytes) as unknown as SharedArrayBuffer)
    : new SharedArrayBuffer(bytes)
