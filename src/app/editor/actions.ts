'use server';

import { DocNode, EditionPayload } from '@/app/editor/(lib)/model';

/** The editor only runs locally, like /preview. */
const devOnly = () => {
    if (process.env.NODE_ENV === 'production') {
        throw new Error('The editor only runs locally.');
    }
};

const lib = () => import('@/app/editor/(lib)/edition-file');

async function loadEdition(n: number) {
    devOnly();
    return (await lib()).loadEditionFile(n);
}

async function getEditionHash(n: number) {
    devOnly();
    return (await lib()).hashEditionFile(n);
}

async function saveEdition(
    n: number,
    payload: EditionPayload,
    baseHash: string
) {
    devOnly();
    return (await lib()).saveEditionFile(n, payload, baseHash);
}

/** A block as formatted TSX, for "Edit as TSX". */
async function blockToSource(node: DocNode) {
    devOnly();
    const { formatTsx } = await lib();
    const { blockToTsx } = await import('@/app/editor/(lib)/to-tsx');
    const wrapped = `const x = (\n<>${blockToTsx(node)}</>\n);\n`;
    const formatted = await formatTsx(wrapped, 'block.tsx');
    // Drop the wrapper and its indentation.
    const lines = formatted.split('\n');
    const start = lines.findIndex((line) => line.trim() === '<>');
    const end = lines.findLastIndex((line) => line.trim() === '</>');
    if (start < 0 || end < 0) return blockToTsx(node);
    return lines
        .slice(start + 1, end)
        .map((line) => line.replace(/^ {8}/, ''))
        .join('\n');
}

/** Code from a TSX block back into editor nodes. */
async function sourceToNodes(
    source: string,
    parentType: string
): Promise<{ ok: true; nodes: DocNode[] } | { ok: false; message: string }> {
    devOnly();
    const { loadTs } = await lib();
    const { snippetToNodes } = await import('@/app/editor/(lib)/from-tsx');
    try {
        return {
            ok: true,
            nodes: snippetToNodes(await loadTs(), source, parentType),
        };
    } catch (error) {
        return {
            ok: false,
            message: error instanceof Error ? error.message : String(error),
        };
    }
}

/** A page's <title>, to fill in a FoundItem from a pasted link. */
async function fetchTitle(url: string) {
    devOnly();
    try {
        const response = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (link preview)' },
            signal: AbortSignal.timeout(5000),
        });
        const html = (await response.text()).slice(0, 200_000);
        const og = html.match(
            /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i
        );
        const title = og?.[1] ?? html.match(/<title[^>]*>([^<]*)</i)?.[1];
        if (!title) return null;
        return title
            .replace(/&amp;/g, '&')
            .replace(/&#39;|&#x27;|&apos;/g, "'")
            .replace(/&quot;/g, '"')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/\s+/g, ' ')
            .trim();
    } catch {
        return null;
    }
}

export {
    loadEdition,
    getEditionHash,
    saveEdition,
    blockToSource,
    sourceToNodes,
    fetchTitle,
};
