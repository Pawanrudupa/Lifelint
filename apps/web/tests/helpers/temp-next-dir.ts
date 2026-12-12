import fs from "node:fs";
import path from "node:path";

const WEB_ROOT = path.resolve(__dirname, "..", "..");
const REPO_ROOT = path.resolve(WEB_ROOT, "..", "..");
const TMP_BASE = path.join(WEB_ROOT, ".tmp-e2e");

const COPIED_FILES = [
  "package.json",
  "next.config.ts",
  "next-env.d.ts",
  "tailwind.config.ts",
  "postcss.config.mjs",
] as const;

export interface TempNextApp {
  tmpRoot: string;
  appDir: string;
  nextBin: string;
  cleanup: () => void;
}

/**
 * Stages a self-contained copy of the Next.js app under gitignored
 * `apps/web/.tmp-e2e/`. Because `next dev` / `next build` runs with
 * `cwd: appDir`, Node resolves `apps/web/node_modules` from the parent tree
 * without symlinks or junctions, and Next's edits to `tsconfig.json`,
 * `next-env.d.ts`, and `.next` never touch tracked files even if killed mid-run.
 */
export function createTempNextApp(prefix = "lifelint-next-"): TempNextApp {
  fs.mkdirSync(TMP_BASE, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(TMP_BASE, prefix));

  fs.cpSync(path.join(REPO_ROOT, "contracts"), path.join(tmpRoot, "contracts"), {
    recursive: true,
  });
  fs.cpSync(path.join(WEB_ROOT, "src"), path.join(tmpRoot, "src"), { recursive: true });
  fs.cpSync(path.join(WEB_ROOT, "public"), path.join(tmpRoot, "public"), { recursive: true });

  for (const file of COPIED_FILES) {
    const srcPath = path.join(WEB_ROOT, file);
    if (fs.existsSync(srcPath)) {
      fs.copyFileSync(srcPath, path.join(tmpRoot, file));
    }
  }

  const tsconfig = JSON.parse(fs.readFileSync(path.join(WEB_ROOT, "tsconfig.json"), "utf-8")) as {
    compilerOptions?: { paths?: Record<string, string[]> };
    include?: string[];
    [key: string]: unknown;
  };
  tsconfig.compilerOptions = tsconfig.compilerOptions ?? {};
  tsconfig.compilerOptions.paths = {
    ...(tsconfig.compilerOptions.paths ?? {}),
    "@contracts/*": ["./contracts/*"],
  };
  tsconfig.include = ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"];
  fs.writeFileSync(path.join(tmpRoot, "tsconfig.json"), JSON.stringify(tsconfig, null, 2), "utf-8");

  const cleanup = () => {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== "EPERM" && code !== "EBUSY" && code !== "ENOTEMPTY") {
        throw error;
      }
    }
  };

  return {
    tmpRoot,
    appDir: tmpRoot,
    nextBin: path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next"),
    cleanup,
  };
}
