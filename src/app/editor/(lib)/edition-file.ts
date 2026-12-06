import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type * as TS from 'typescript';
import {
    EditionPayload,
    IMPORT_FROM,
    LoadedEdition,
} from '@/app/editor/(lib)/model';
import { contentToDoc, parseTsx, unwrap } from '@/app/editor/(lib)/from-tsx';
import { docToTsx } from '@/app/editor/(lib)/to-tsx';

/**
 * Reading and writing edition files. Dev only: TypeScript and Prettier are
 * loaded lazily so nothing here runs, or is needed, in production.
 */

const CONTENT_DIR = path.join(process.cwd(), 'src/app/(email-content)');

const loadTs = async () => {
    const mod = await import('typescript');
    return (mod.default ?? mod) as typeof TS;
};

const hashOf = (text: string) =>
    createHash('sha256').update(text).digest('hex');

const editionPath = (n: number) =>
    path.join(CONTENT_DIR, `${String(n).padStart(3, '0')}.tsx`);

/** Edition numbers listed in editions.ts (the current format only). */
const listEditions = async () => {
    const source = await fs.readFile(
        path.join(CONTENT_DIR, 'editions.ts'),
        'utf8'
    );
    const numbers = [...source.matchAll(/import\s*\{\s*edition(\d+)\s*\}/g)]
        .map((m) => Number(m[1]))
        .sort((a, b) => a - b);
    return numbers;
};

interface Parts {
    sf: TS.SourceFile;
    content: TS.Expression;
    vibe?: TS.StringLiteral;
    colors?: TS.ArrayLiteralExpression;
}

/** The edition object's `content`, `vibe` and `colors` initialisers. */
const findParts = (ts: typeof TS, file: string, source: string): Parts => {
    const sf = parseTsx(ts, file, source);
    let content: TS.Expression | undefined;
    let vibe: TS.StringLiteral | undefined;
    let colors: TS.ArrayLiteralExpression | undefined;
    const walk = (node: TS.Node) => {
        if (ts.isPropertyAssignment(node)) {
            const name = node.name.getText(sf);
            const init = node.initializer;
            if (name === 'content') content = init;
            if (name === 'vibe' && ts.isStringLiteral(init)) vibe = init;
            if (name === 'colors' && ts.isArrayLiteralExpression(init)) {
                colors = init;
            }
        }
        ts.forEachChild(node, walk);
    };
    walk(sf);
    if (!content) throw new Error(`No \`content\` in ${file}`);
    return { sf, content, vibe, colors };
};

const loadEditionFile = async (n: number): Promise<LoadedEdition> => {
    const file = editionPath(n);
    const source = await fs.readFile(file, 'utf8');
    const ts = await loadTs();
    const { sf, content, vibe, colors } = findParts(ts, file, source);
    return {
        number: n,
        file: path.relative(process.cwd(), file),
        hash: hashOf(source),
        vibe: vibe?.text ?? '',
        colors:
            colors?.elements
                .filter(ts.isStringLiteral)
                .map((element) => element.text) ?? [],
        doc: contentToDoc(ts, sf, content),
    };
};

const hashEditionFile = async (n: number) =>
    hashOf(await fs.readFile(editionPath(n), 'utf8'));

/** Every component the content uses, including inside raw code blocks. */
const componentsUsed = (tsx: string) =>
    new Set([...tsx.matchAll(/<([A-Z]\w*)/g)].map((match) => match[1]));

/**
 * Rewrites the component imports to match what the content uses, so adding a
 * Question in the editor also imports it. Other imports are left alone, and an
 * import that already matches is kept as written.
 */
const syncImports = (
    ts: typeof TS,
    sf: TS.SourceFile,
    used: Set<string>
): Array<{ start: number; end: number; text: string }> => {
    const edits: Array<{ start: number; end: number; text: string }> = [];
    const byModule = new Map<string, string[]>();
    for (const name of used) {
        const from = IMPORT_FROM[name];
        if (!from) continue;
        byModule.set(from, [...(byModule.get(from) ?? []), name]);
    }
    const seen = new Set<string>();
    let lastImportEnd = 0;
    for (const statement of sf.statements) {
        if (!ts.isImportDeclaration(statement)) continue;
        lastImportEnd = statement.end;
        const from = (statement.moduleSpecifier as TS.StringLiteral).text;
        const bindings = statement.importClause?.namedBindings;
        if (!bindings || !ts.isNamedImports(bindings)) continue;
        if (!Object.values(IMPORT_FROM).includes(from)) continue;
        seen.add(from);
        const existing = bindings.elements.map((e) => e.name.text);
        // Names from this module the editor doesn't manage stay imported.
        const keep = existing.filter((name) => IMPORT_FROM[name] !== from);
        const wanted = [...new Set([...keep, ...(byModule.get(from) ?? [])])];
        const same =
            wanted.length === existing.length &&
            wanted.every((name) => existing.includes(name));
        if (same) continue;
        const text = wanted.length
            ? `import { ${wanted.sort().join(', ')} } from '${from}';`
            : '';
        edits.push({
            start: statement.getStart(sf),
            end: statement.end,
            text,
        });
    }
    const missing = [...byModule.keys()].filter((from) => !seen.has(from));
    if (missing.length) {
        const text = missing
            .map(
                (from) =>
                    `\nimport { ${byModule.get(from)!.sort().join(', ')} } from '${from}';`
            )
            .join('');
        edits.push({ start: lastImportEnd, end: lastImportEnd, text });
    }
    return edits;
};

const formatTsx = async (source: string, file: string) => {
    const prettier = await import('prettier');
    const config = await prettier.resolveConfig(file);
    return prettier.format(source, { ...config, filepath: file });
};

type SaveResult =
    | { ok: true; hash: string; changed: boolean }
    | { ok: false; reason: 'conflict'; current: LoadedEdition }
    | { ok: false; reason: 'error'; message: string };

const saveEditionFile = async (
    n: number,
    payload: EditionPayload,
    baseHash: string
): Promise<SaveResult> => {
    const file = editionPath(n);
    const source = await fs.readFile(file, 'utf8');
    if (hashOf(source) !== baseHash) {
        return {
            ok: false,
            reason: 'conflict',
            current: await loadEditionFile(n),
        };
    }
    const ts = await loadTs();
    const { sf, content, vibe, colors } = findParts(ts, file, source);
    const contentTsx = docToTsx(payload.doc);
    const inner = unwrap(ts, content);
    const edits = [
        { start: inner.getStart(sf), end: inner.end, text: contentTsx },
        ...syncImports(ts, sf, componentsUsed(contentTsx)),
    ];
    if (vibe) {
        edits.push({
            start: vibe.getStart(sf),
            end: vibe.end,
            text: JSON.stringify(payload.vibe),
        });
    }
    if (colors && payload.colors.length) {
        edits.push({
            start: colors.getStart(sf),
            end: colors.end,
            text: `[${payload.colors.map((c) => JSON.stringify(c)).join(', ')}]`,
        });
    }
    let next = source;
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
        next = next.slice(0, edit.start) + edit.text + next.slice(edit.end);
    }
    let formatted: string;
    try {
        formatted = await formatTsx(next, file);
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
            ok: false,
            reason: 'error',
            message: `The TSX doesn't parse, so nothing was saved. ${message.split('\n')[0]}`,
        };
    }
    if (formatted === source) {
        return { ok: true, hash: baseHash, changed: false };
    }
    await fs.writeFile(file, formatted);
    return { ok: true, hash: hashOf(formatted), changed: true };
};

export {
    listEditions,
    loadEditionFile,
    hashEditionFile,
    saveEditionFile,
    formatTsx,
    loadTs,
};
export type { SaveResult };
