import { defineConfig } from "vitest/config";

/** The same "@/" as tsconfig.json, so tests can load the API routes. */
export default defineConfig({ resolve: { alias: { "@": import.meta.dirname } } });
