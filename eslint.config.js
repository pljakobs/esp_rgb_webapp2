import js from "@eslint/js";
import vue from "eslint-plugin-vue";
import prettier from "eslint-config-prettier";
import globals from "globals";

export default [
  {
    ignores: [
      "dist/",
      "src-cordova/",
      ".quasar/",
      "node_modules/",
      "quasar.config.*.temporary.compiled*",
      // Nested git worktrees are separate checkouts, not part of this tree.
      ".worktrees/",
      // TypeScript sources need @typescript-eslint parsing; not set up yet.
      "**/*.ts",
    ],
  },
  js.configs.recommended,
  ...vue.configs["flat/essential"],
  prettier,
  {
    files: ["**/*.js", "**/*.vue"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      "no-console": process.env.NODE_ENV === "production" ? "warn" : "off",
      "no-debugger": process.env.NODE_ENV === "production" ? "warn" : "off",
      // Burn-down complete (#331): these rules fail on violations again.
      "no-unused-vars": ["error", {
        argsIgnorePattern: "^_",
        varsIgnorePattern: "^_",
        caughtErrorsIgnorePattern: "^_",
      }],
      "no-undef": "error",
      "no-useless-escape": "error",
      "no-empty": "error",
      "no-dupe-class-members": "error",
      "vue/no-dupe-keys": "error",
      "vue/return-in-computed-property": "error",
      // Deferred: deep prop mutation in TransitionPanel/sceneDialog is folded
      // into the dialog restructure (#357); keep as warning until then.
      "vue/no-mutating-props": "warn",
    },
  },
  {
    files: [
      "**/*.spec.js",
      "**/*.spec.ts",
      "**/__tests__/**",
      "vitest.setup.js",
    ],
    languageOptions: {
      globals: {
        describe: "readonly",
        it: "readonly",
        test: "readonly",
        expect: "readonly",
        vi: "readonly",
        beforeEach: "readonly",
        afterEach: "readonly",
        beforeAll: "readonly",
        afterAll: "readonly",
      },
    },
  },
];
