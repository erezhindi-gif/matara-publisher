import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname) } },
  test: {
    include: ["tests/**/*.test.ts", "tests/**/*.test.mjs"],
    // השרת והתוסף נבדקים מול מסד נתונים אחד ודפדפן אחד - לא במקביל
    fileParallelism: false,
    testTimeout: 120000,
    hookTimeout: 120000,
  },
});
