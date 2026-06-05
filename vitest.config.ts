import path from "node:path"
import { defineConfig } from "vitest/config"

export default defineConfig({
  resolve: {
    alias: [
      // Resolve Plasmo shorthand aliases to src/
      // e.g. ~lib/foo → src/lib/foo, ~constants/foo → src/constants/foo
      { find: /^~(lib|constants|assets)(\/|$)(.*)/, replacement: path.resolve(__dirname, "./src/$1/$3") },
      // Mirror tsconfig.json's "~*" → "./*"
      {
        find: /^~(.*)/,
        replacement: path.resolve(__dirname, "./") + "/$1"
      }
    ]
  },
  test: {
    environment: "node",
    globals: false,
    include: ["src/**/*.test.ts"],
    exclude: [
      "node_modules/**",
      "build/**",
      ".plasmo/**"
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: ["src/lib/**/*.ts"],
      exclude: [
        "src/lib/**/index.ts",
        "src/lib/**/*.test.ts",
        "src/lib/__fixtures__/**"
      ]
    }
  }
})
