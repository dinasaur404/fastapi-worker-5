// @ts-nocheck
/* eslint-disable */
import { WorkflowEntrypoint } from "cloudflare:workers";

export class CI extends WorkflowEntrypoint {
	async run(event: any, step: any) {
		const { checkout } = event.payload;

		const installStart = Date.now();
		const install = await step.runner("install", {
			image: "workflows/python",
			command: "cd repo && uv venv .venv && uv pip install --python .venv/bin/python -r requirements-test.txt",
			inputs: [checkout],
			outputs: { venv: "repo/.venv" },
			instanceSize: "standard-2",
			cache: "auto",
		});
		const installMs = Date.now() - installStart;

		const runCheck = async (name: string, command: string, useVenv = false) => {
			const t0 = Date.now();
			const res = await step.runner(name, {
				image: "workflows/python",
				command,
				inputs: useVenv ? [checkout, install.outputs.venv] : [checkout],
				instanceSize: "standard-2",
				allowFailure: true,
			});
			return {
				name,
				passed: res.exitCode === 0,
				exitCode: res.exitCode,
				cached: res.cached === true,
				durationMs: Date.now() - t0,
				logs: res.logs?.data ?? "",
			};
		};

		const checks = await Promise.all([
			runCheck("py-syntax", "cd repo && python3 -m py_compile \"src/asgi.py\" \"src/exceptions.py\" \"src/logger.py\" \"src/uvicorn.py\" \"src/worker.py\" \"tests/test_worker.py\" && echo \"py_compile OK (6 files)\"", false),
			runCheck("validate-config", "cd repo && node -e 'const fs=require(\"fs\"); const s=fs.readFileSync(\"wrangler.jsonc\",\"utf8\").replace(/^\\s*\\/\\/.*$/gm,\"\").replace(/\\/\\*[\\s\\S]*?\\*\\//g,\"\").replace(/,(\\s*[}\\]])/g,\"$1\"); JSON.parse(s); console.log(\"wrangler.jsonc valid\");' && test -s vendor.txt && echo \"vendor.txt OK ($(wc -l < vendor.txt) lines)\" && python3 -c 'import tomllib; tomllib.load(open(\"pyproject.toml\",\"rb\")); print(\"pyproject.toml valid\")'", false),
			runCheck("ruff", "cd repo && .venv/bin/ruff check .", true),
			runCheck("pytest-collect", "cd repo && .venv/bin/pytest --collect-only", true),
		]);

		const steps = [
			{
				name: "install",
				passed: install.exitCode === 0,
				exitCode: install.exitCode,
				cached: install.cached === true,
				durationMs: installMs,
				logs: install.logs?.data ?? "",
			},
			...checks,
		];

		const failed = steps.filter((s) => !s.passed);
		return {
			passed: failed.length === 0,
			steps,
			logs: failed.map((s) => `=== ${s.name} ===\n${s.logs}`).join("\n\n"),
		};
	}
}
