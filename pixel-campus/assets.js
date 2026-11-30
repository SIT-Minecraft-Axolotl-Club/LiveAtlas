// The standalone HTML resolves these same paths from its embedded files.
export function asset(path){
 return globalThis.pixelSitFile ? globalThis.pixelSitFile(path) : new URL(path,document.baseURI).href
}
