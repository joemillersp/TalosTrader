import { defineConfig, devices } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default defineConfig({
    testDir: './e2e',
    fullyParallel: false,
    workers: 1,
    retries: process.env.CI ? 1 : 0,
    reporter: 'list',
    use: {
        baseURL: 'http://127.0.0.1:5183',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
    webServer: [
        {
            command: 'dotnet run --project ../TalosTrader.Server --no-launch-profile --urls http://127.0.0.1:5152',
            url: 'http://127.0.0.1:5152/api/health',
            reuseExistingServer: false,
            timeout: 120_000,
            env: {
                ASPNETCORE_ENVIRONMENT: 'Development',
                PaperTrading__DataDirectory: join(tmpdir(), `talostrader-e2e-${randomUUID()}`),
            },
        },
        {
            command: 'npm run dev -- --port 5183',
            url: 'http://127.0.0.1:5183',
            reuseExistingServer: false,
            env: { TALOS_API_TARGET: 'http://127.0.0.1:5152' },
        },
    ],
});
