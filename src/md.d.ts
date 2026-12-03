/** Build inlines text assets: `--loader:.md=text` (see `scripts/build.mjs`). */
declare module '*.md' {
  const content: string
  export default content
}