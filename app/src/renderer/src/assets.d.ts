// Static assets imported by the renderer (bundled by Vite).
declare module '*.png' {
  const src: string
  export default src
}
