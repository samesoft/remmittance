import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/src/generated/**",
      "supabase/.temp/**",
      "supabase/.branches/**",
    ],
  },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  {
    // Plain Node scripts and the PM2 CommonJS file run outside TypeScript.
    files: ["scripts/**/*.mjs", "deploy/**/*.cjs"],
    languageOptions: {
      globals: {
        console: "readonly",
        Buffer: "readonly",
        process: "readonly",
        require: "readonly",
        module: "writable",
        __dirname: "readonly",
      },
    },
  },
  {
    files: ["**/*.cjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
);
