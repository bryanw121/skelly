// A stylesheet as text, inside the code that uses it (Vite's ?inline; components/DayPicker.tsx).
declare module '*.css?inline' { const css: string; export default css; }
