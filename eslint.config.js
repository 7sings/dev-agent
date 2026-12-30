import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import { defineConfig } from 'eslint/config';

export default defineConfig([
    {
        ignores: [
            'node_modules/**',
            'dist/**',
            'coverage/**',
        ],
    },
    {
        files: ['src/**/*.ts'],

        extends: [
            js.configs.recommended,
            tseslint.configs.recommended,
        ],

        languageOptions: {
            parserOptions: {
                projectService: true,
                tsconfigRootDir: import.meta.dirname,
            },
        },

        rules: {
            // 禁止未处理的 Promise
            '@typescript-eslint/no-floating-promises': 'error',

            // 禁止在不接受 Promise 的位置使用异步函数
            '@typescript-eslint/no-misused-promises': 'error',

            // 禁止 await 非 Promise 类对象
            '@typescript-eslint/await-thenable': 'warn',

            // 禁止显式 any
            '@typescript-eslint/no-explicit-any': 'warn',

            // 未使用的变量
            '@typescript-eslint/no-unused-vars': [
                'warn',
                {
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                },
            ],

            // 建议使用类型导入
            '@typescript-eslint/consistent-type-imports': 'warn',

            // 避免不必要的类型断言
            '@typescript-eslint/no-unnecessary-type-assertion': 'warn',
        },
    },
]);