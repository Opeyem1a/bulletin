import {
    BLOCKS,
    DocMark,
    DocNode,
    MARKS,
    MARK_ORDER,
    componentForBlock,
    componentForMark,
} from '@/app/editor/(lib)/model';

/**
 * Editor JSON to TSX. The output is one long line per block; Prettier lays it
 * out (and adds `{' '}` where wrapping would eat a space).
 */

/** Text blocks left out of the file while empty, so it always type-checks. */
const DROP_WHEN_EMPTY = new Set([
    'paragraph',
    'heading',
    'aside',
    'listItem',
    'section',
    'list',
    'foundList',
]);

const ENTITY = /&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i;

const escapeText = (text: string) =>
    /[{}<>\n]/.test(text) || ENTITY.test(text)
        ? `{${JSON.stringify(text)}}`
        : text;

const attrsToTsx = (
    spec: Record<string, string>,
    attrs: Record<string, unknown> = {}
) =>
    Object.keys(spec)
        .map((name) => {
            const value = attrs[name];
            if (spec[name] === 'boolean') return value ? ` ${name}` : '';
            if (spec[name] === 'number') return ` ${name}={${Number(value)}}`;
            const text = String(value ?? '');
            return /["&\n{}]/.test(text)
                ? ` ${name}={${JSON.stringify(text)}}`
                : ` ${name}="${text}"`;
        })
        .join('');

const sameMark = (a: DocMark, b: DocMark) =>
    a.type === b.type && JSON.stringify(a.attrs) === JSON.stringify(b.attrs);

const openMark = (mark: DocMark) => {
    const name = componentForMark(mark.type);
    if (!name) return '';
    return `<${name}${attrsToTsx(MARKS[name].attrs, mark.attrs)}>`;
};

const closeMark = (mark: DocMark) => {
    const name = componentForMark(mark.type);
    return name ? `</${name}>` : '';
};

/** Text and inline atoms, nesting marks so ones already open stay open. */
const inlineToTsx = (nodes: DocNode[] = []) => {
    let out = '';
    const open: DocMark[] = [];
    for (const node of nodes) {
        const marks = [...(node.marks ?? [])].sort(
            (a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type)
        );
        let keep = 0;
        while (
            keep < open.length &&
            marks.some((mark) => sameMark(mark, open[keep]))
        ) {
            keep++;
        }
        while (open.length > keep) out += closeMark(open.pop()!);
        for (const mark of marks) {
            if (open.some((o) => sameMark(o, mark))) continue;
            out += openMark(mark);
            open.push(mark);
        }
        if (node.type === 'text') out += escapeText(node.text ?? '');
        else if (node.type === 'rawInline') out += String(node.attrs?.source);
    }
    while (open.length) out += closeMark(open.pop()!);
    return out;
};

const blockToTsx = (node: DocNode): string => {
    if (node.type === 'rawBlock') return String(node.attrs?.source ?? '');
    const name = componentForBlock(node.type);
    if (!name) return '';
    const spec = BLOCKS[name];
    const inner =
        spec.holds === 'inline'
            ? inlineToTsx(node.content)
            : (node.content ?? []).map(blockToTsx).join('');
    if (!inner.trim() && DROP_WHEN_EMPTY.has(node.type)) return '';
    // A found item just added and not yet filled in.
    if (
        node.type === 'foundItem' &&
        !inner.trim() &&
        !node.attrs?.url &&
        !node.attrs?.title
    ) {
        return '';
    }
    const attrs = attrsToTsx(spec.attrs, node.attrs);
    return inner
        ? `<${name}${attrs}>${inner}</${name}>`
        : `<${name}${attrs} />`;
};

/** The whole `content` expression of an edition. */
const docToTsx = (doc: DocNode) =>
    `<>${(doc.content ?? []).map(blockToTsx).join('')}</>`;

export { docToTsx, blockToTsx };
