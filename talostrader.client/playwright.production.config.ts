import { defineConfig } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import base from './playwright.config';

export default defineConfig({
    ...base,
    testMatch: 'workspace.spec.ts',
    grep: /reviewing a trade|layouts/,
    webServer: {
        command: 'dotnet TalosTrader.Server.dll --urls http://127.0.0.1:5183',
        cwd: resolve(dirname(fileURLToPath(import.meta.url)), '../artifacts/publish'),
        url: 'http://127.0.0.1:5183/api/health',
        reuseExistingServer: false,
        env: {
            ASPNETCORE_ENVIRONMENT: 'Production',
            PaperTrading__DataDirectory: join(tmpdir(), `talostrader-publish-test-${randomUUID()}`),
        },
    },
});
