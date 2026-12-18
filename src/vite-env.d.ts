/// <reference types="vite/client" />
/// <reference types="vite-plugin-monkey/client" />
/// / <reference types="vite-plugin-monkey/global" />
/// <reference types="vite-plugin-monkey/style" />

declare module '*.css?inline' {
  const css: string
  export default css
}
