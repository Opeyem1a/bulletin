/**
 * The editor's document is Tiptap (ProseMirror) JSON. This file maps each
 * email component to a node or mark in that JSON, so an edition's `content`
 * can go from TSX to the editor and back without loss.
 *
 * To make a new component editable, add it here, then give it a node or mark
 * in `(ui)/schema.ts`. Until then it shows in the editor as a TSX code block
 * and is written back unchanged.
 */

interface DocMark {
    type: string;
    attrs?: Record<string, unknown>;
}

interface DocNode {
    type: string;
    attrs?: Record<string, unknown>;
    content?: DocNode[];
    text?: string;
    marks?: DocMark[];
}

type AttrKind = 'string' | 'number' | 'boolean';

interface BlockSpec {
    /** The node's name in the editor schema. */
    type: string;
    /** `inline`: text and marks. `block`: other blocks. */
    holds: 'inline' | 'block';
    attrs: Record<string, AttrKind>;
    /** Node types allowed as direct children (for `block` holders). */
    children?: string[];
}

/** Components that become nodes. Aside is a block on its own, a mark in text. */
const BLOCKS: Record<string, BlockSpec> = {
    Section: {
        type: 'section',
        holds: 'block',
        attrs: {},
        children: [
            'paragraph',
            'heading',
            'aside',
            'list',
            'foundList',
            'question',
        ],
    },
    Heading: { type: 'heading', holds: 'inline', attrs: {} },
    Paragraph: { type: 'paragraph', holds: 'inline', attrs: {} },
    Aside: { type: 'aside', holds: 'inline', attrs: {} },
    List: {
        type: 'list',
        holds: 'block',
        attrs: { ordered: 'boolean' },
        children: ['listItem'],
    },
    ListItem: { type: 'listItem', holds: 'inline', attrs: {} },
    FoundList: {
        type: 'foundList',
        holds: 'block',
        attrs: {},
        children: ['foundItem'],
    },
    FoundItem: {
        type: 'foundItem',
        holds: 'inline',
        attrs: { url: 'string', title: 'string' },
    },
    Question: {
        type: 'question',
        holds: 'block',
        attrs: { id: 'number', text: 'string' },
        children: ['paragraph', 'aside', 'list'],
    },
};

/** Components that become marks on text. */
const MARKS: Record<string, { type: string; attrs: Record<string, AttrKind> }> =
    {
        Link: { type: 'link', attrs: { href: 'string' } },
        Highlight: { type: 'highlight', attrs: {} },
        Aside: { type: 'asideMark', attrs: {} },
        Struck: { type: 'struck', attrs: {} },
        Em: { type: 'em', attrs: {} },
    };

/** Outermost first, matching the mark order in the editor schema. */
const MARK_ORDER = ['link', 'highlight', 'asideMark', 'struck', 'em'];

/** The top-level node types allowed in an edition's content. */
const TOP_LEVEL = ['section'];

/** Where each component is imported from in an edition file. */
const IMPORT_FROM: Record<string, string> = {
    Section: '@/app/(components)/section',
    Heading: '@/app/(components)/text',
    Paragraph: '@/app/(components)/text',
    Aside: '@/app/(components)/text',
    Em: '@/app/(components)/text',
    Link: '@/app/(components)/text',
    Highlight: '@/app/(components)/text',
    Struck: '@/app/(components)/text',
    List: '@/app/(components)/text',
    ListItem: '@/app/(components)/text',
    FoundList: '@/app/(components)/found',
    FoundItem: '@/app/(components)/found',
    Question: '@/app/(components)/question',
};

const componentForBlock = (type: string) =>
    Object.keys(BLOCKS).find((name) => BLOCKS[name].type === type);

const componentForMark = (type: string) =>
    Object.keys(MARKS).find((name) => MARKS[name].type === type);

/** Children a block node may hold, plus raw code blocks anywhere. */
const allowedChildren = (parentType: string): string[] => {
    if (parentType === 'doc') return [...TOP_LEVEL, 'rawBlock'];
    const spec = BLOCKS[componentForBlock(parentType) ?? ''];
    return [...(spec?.children ?? []), 'rawBlock'];
};

interface EditionMeta {
    vibe: string;
    colors: string[];
}

interface EditionPayload extends EditionMeta {
    doc: DocNode;
}

interface LoadedEdition extends EditionPayload {
    number: number;
    /** sha256 of the file as loaded; saves are refused if the file changed. */
    hash: string;
    file: string;
}

export {
    BLOCKS,
    MARKS,
    MARK_ORDER,
    TOP_LEVEL,
    IMPORT_FROM,
    componentForBlock,
    componentForMark,
    allowedChildren,
};
export type {
    DocMark,
    DocNode,
    AttrKind,
    BlockSpec,
    EditionMeta,
    EditionPayload,
    LoadedEdition,
};
