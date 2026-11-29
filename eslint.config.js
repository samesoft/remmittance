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
);
