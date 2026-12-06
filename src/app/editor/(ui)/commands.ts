import { Editor, Extension, JSONContent, Range } from '@tiptap/core';
import { Node as PMNode, ResolvedPos } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { EditorView } from '@tiptap/pm/view';
import Suggestion, { SuggestionProps } from '@tiptap/suggestion';

/**
 * Block-level editing: the / menu, moving blocks, leaving lists, and pasting
 * links.
 */

const CONTAINERS = new Set(['section', 'question']);

/** Depth of the block the cursor is in whose parent is a section or question. */
const blockDepth = ($pos: ResolvedPos) => {
    for (let d = $pos.depth; d > 0; d--) {
        if (CONTAINERS.has($pos.node(d - 1).type.name)) return d;
    }
    return null;
};

const depthOf = ($pos: ResolvedPos, type: string) => {
    for (let d = $pos.depth; d > 0; d--) {
        if ($pos.node(d).type.name === type) return d;
    }
    return null;
};

const isEmptyTextBlock = (node: PMNode) =>
    node.isTextblock && node.content.size === 0;

/** Puts the cursor in the first text block at or after `pos`. */
const focusFrom = (editor: Editor, pos: number) => {
    const { state, view } = editor;
    const tr = state.tr;
    let target = pos;
    state.doc.nodesBetween(pos, state.doc.content.size, (node, nodePos) => {
        if (target !== pos) return false;
        if (node.isTextblock || node.type.name === 'rawBlock') {
            target = node.isTextblock ? nodePos + 1 : nodePos;
            return false;
        }
        return true;
    });
    tr.setSelection(TextSelection.near(state.doc.resolve(target)));
    view.dispatch(tr.scrollIntoView());
    view.focus();
};

/**
 * Inserts blocks where the cursor is: replacing the current block if it is an
 * empty paragraph, otherwise after it.
 */
const insertBlocks = (editor: Editor, content: JSONContent[]) => {
    const { $from } = editor.state.selection;
    const d = blockDepth($from);
    if (d === null) return;
    const node = $from.node(d);
    const start = $from.before(d);
    const replace = node.type.name === 'paragraph' && isEmptyTextBlock(node);
    const range = replace
        ? { from: start, to: start + node.nodeSize }
        : $from.after(d);
    editor.chain().insertContentAt(range, content).run();
    focusFrom(editor, start + (replace ? 0 : node.nodeSize));
};

/** A new section after the current one (or in place of an empty one). */
const insertSection = (editor: Editor, content: JSONContent[]) => {
    const { $from } = editor.state.selection;
    const d = depthOf($from, 'section');
    if (d === null) return;
    const section = $from.node(d);
    const start = $from.before(d);
    const empty =
        section.childCount === 1 && isEmptyTextBlock(section.firstChild!);
    const range = empty
        ? { from: start, to: start + section.nodeSize }
        : $from.after(d);
    editor.chain().insertContentAt(range, { type: 'section', content }).run();
    focusFrom(editor, start + (empty ? 0 : section.nodeSize));
};

/** Turns the current text block into another kind of text block. */
const setTextBlock = (editor: Editor, type: string) => {
    const { $from } = editor.state.selection;
    const d = blockDepth($from);
    if (d !== null && $from.node(d).isTextblock) {
        editor.chain().setNode(type).run();
    } else {
        insertBlocks(editor, [{ type }]);
    }
};

const emptyFoundItem = { type: 'foundItem', attrs: { url: '', title: '' } };

interface SlashItem {
    title: string;
    hint: string;
    keywords: string;
    run: (editor: Editor) => void;
    /** Only offered where this returns true. */
    when?: (editor: Editor) => boolean;
}

const inside = (type: string) => (editor: Editor) =>
    depthOf(editor.state.selection.$from, type) !== null;

const SLASH_ITEMS: SlashItem[] = [
    {
        title: 'Found item',
        hint: 'Another link in this list',
        keywords: 'found item link',
        when: inside('foundList'),
        run: (editor) => {
            const { $from } = editor.state.selection;
            const d = depthOf($from, 'foundItem');
            if (d === null) return;
            const after = $from.after(d);
            editor.chain().insertContentAt(after, emptyFoundItem).run();
            focusFrom(editor, after);
        },
    },
    {
        title: 'Paragraph',
        hint: 'Body text',
        keywords: 'paragraph text p',
        run: (editor) => setTextBlock(editor, 'paragraph'),
    },
    {
        title: 'Heading',
        hint: 'Section title',
        keywords: 'heading title h2',
        run: (editor) => setTextBlock(editor, 'heading'),
    },
    {
        title: 'Aside',
        hint: 'Smaller, muted line',
        keywords: 'aside muted note ps',
        run: (editor) => setTextBlock(editor, 'aside'),
    },
    {
        title: 'Bulleted list',
        hint: '<List>',
        keywords: 'list bullet ul',
        run: (editor) =>
            insertBlocks(editor, [
                { type: 'list', content: [{ type: 'listItem' }] },
            ]),
    },
    {
        title: 'Numbered list',
        hint: '<List ordered>',
        keywords: 'list numbered ordered ol',
        run: (editor) =>
            insertBlocks(editor, [
                {
                    type: 'list',
                    attrs: { ordered: true },
                    content: [{ type: 'listItem' }],
                },
            ]),
    },
    {
        title: 'Found list',
        hint: 'Links, each with a line on why',
        keywords: 'found list links',
        run: (editor) =>
            insertBlocks(editor, [
                { type: 'foundList', content: [emptyFoundItem] },
            ]),
    },
    {
        title: 'Question',
        hint: 'A WDYT question, in its own section',
        keywords: 'question wdyt',
        run: (editor) =>
            insertSection(editor, [
                {
                    type: 'question',
                    attrs: { id: 0, text: '' },
                    content: [{ type: 'paragraph' }],
                },
            ]),
    },
    {
        title: 'Section',
        hint: 'New section with a heading',
        keywords: 'section new',
        run: (editor) =>
            insertSection(editor, [{ type: 'heading' }, { type: 'paragraph' }]),
    },
    {
        title: 'TSX',
        hint: 'Write code by hand',
        keywords: 'tsx code raw jsx',
        run: (editor) =>
            insertBlocks(editor, [{ type: 'rawBlock', attrs: { source: '' } }]),
    },
];

interface SlashState {
    items: SlashItem[];
    index: number;
    rect: DOMRect | null;
    choose: (item: SlashItem) => void;
}

/**
 * The / menu. The menu itself is React (in editor-app); this hands it the
 * state through `onChange`.
 */
const SlashCommand = Extension.create<{
    onChange: (state: SlashState | null) => void;
}>({
    name: 'slashCommand',
    addOptions: () => ({ onChange: () => {} }),
    addProseMirrorPlugins() {
        const onChange = this.options.onChange;
        let current: SlashState | null = null;
        const set = (state: SlashState | null) => {
            current = state;
            onChange(state);
        };
        const fromProps = (props: SuggestionProps<SlashItem, SlashItem>) =>
            set({
                items: props.items,
                index: Math.min(
                    current?.index ?? 0,
                    Math.max(0, props.items.length - 1)
                ),
                rect: props.clientRect?.() ?? null,
                choose: (item) => props.command(item),
            });
        return [
            Suggestion<SlashItem, SlashItem>({
                editor: this.editor,
                char: '/',
                pluginKey: new PluginKey('slashCommand'),
                allow: ({ state, range }) => {
                    const parent = state.doc.resolve(range.from).parent;
                    return parent.isTextblock;
                },
                items: ({ query, editor }) => {
                    const q = query.toLowerCase();
                    return SLASH_ITEMS.filter(
                        (item) =>
                            (!item.when || item.when(editor)) &&
                            (item.title.toLowerCase().includes(q) ||
                                item.keywords.includes(q))
                    );
                },
                command: ({ editor, range, props: item }) => {
                    editor
                        .chain()
                        .deleteRange(range as Range)
                        .run();
                    item.run(editor);
                },
                render: () => ({
                    onStart: (props) => {
                        current = null;
                        fromProps(props);
                    },
                    onUpdate: fromProps,
                    onExit: () => set(null),
                    onKeyDown: ({ event }) => {
                        if (!current || !current.items.length) return false;
                        const n = current.items.length;
                        if (
                            event.key === 'ArrowDown' ||
                            event.key === 'ArrowUp'
                        ) {
                            const step = event.key === 'ArrowDown' ? 1 : -1;
                            set({
                                ...current,
                                index: (current.index + step + n) % n,
                            });
                            return true;
                        }
                        if (event.key === 'Enter' || event.key === 'Tab') {
                            current.choose(current.items[current.index]);
                            return true;
                        }
                        if (event.key === 'Escape') {
                            set(null);
                            return true;
                        }
                        return false;
                    },
                }),
            }),
        ];
    },
});

/** Swaps the node at depth `d` with its previous or next sibling. */
const moveNode = (editor: Editor, d: number, dir: -1 | 1) => {
    const { state, view } = editor;
    const { $from } = state.selection;
    const parent = $from.node(d - 1);
    const index = $from.index(d - 1);
    const target = index + dir;
    if (target < 0 || target >= parent.childCount) return false;
    const node = $from.node(d);
    const sibling = parent.child(target);
    const start = $from.before(d);
    const offset = state.selection.from - start;
    const tr = state.tr;
    if (dir === -1) {
        const siblingStart = start - sibling.nodeSize;
        tr.delete(start, start + node.nodeSize);
        tr.insert(siblingStart, node);
        tr.setSelection(
            TextSelection.near(tr.doc.resolve(siblingStart + offset))
        );
    } else {
        tr.delete(start, start + node.nodeSize);
        const insertAt = start + sibling.nodeSize;
        tr.insert(insertAt, node);
        tr.setSelection(TextSelection.near(tr.doc.resolve(insertAt + offset)));
    }
    view.dispatch(tr.scrollIntoView());
    return true;
};

/** The innermost movable block: a list item, a found item, or a block. */
const movableDepth = ($pos: ResolvedPos) =>
    depthOf($pos, 'foundItem') ?? depthOf($pos, 'listItem') ?? blockDepth($pos);

/** Enter on an empty last item leaves the list for a new paragraph. */
const leaveList = (editor: Editor, itemType: string, listType: string) => {
    const { $from, empty } = editor.state.selection;
    if (!empty) return false;
    const d = depthOf($from, itemType);
    if (d === null || $from.node(d).content.size > 0) return false;
    const item = $from.node(d);
    if (itemType === 'foundItem' && (item.attrs.url || item.attrs.title)) {
        return false;
    }
    const list = $from.node(d - 1);
    if (list.type.name !== listType) return false;
    if ($from.index(d - 1) !== list.childCount - 1) return false;
    const listEnd = $from.after(d - 1);
    const itemStart = $from.before(d);
    const chain = editor.chain();
    if (list.childCount === 1) {
        const listStart = $from.before(d - 1);
        chain.insertContentAt(
            { from: listStart, to: listEnd },
            { type: 'paragraph' }
        );
        chain.run();
        focusFrom(editor, listStart);
    } else {
        chain.insertContentAt(listEnd, { type: 'paragraph' });
        chain.deleteRange({ from: itemStart, to: itemStart + item.nodeSize });
        chain.run();
        focusFrom(editor, itemStart);
    }
    return true;
};

/** Enter in a found item starts a new, empty one rather than a copy. */
const splitFoundItem = (editor: Editor) => {
    if (depthOf(editor.state.selection.$from, 'foundItem') === null) {
        return false;
    }
    return editor
        .chain()
        .splitBlock({ keepMarks: false })
        .command(({ tr }) => {
            const $pos = tr.selection.$from;
            const d = depthOf($pos, 'foundItem');
            if (d === null) return false;
            tr.setNodeMarkup($pos.before(d), undefined, { url: '', title: '' });
            return true;
        })
        .run();
};

const isUrl = (text: string) => /^https?:\/\/\S+$/.test(text.trim());

const BlockKeys = Extension.create<{
    onLink: () => void;
    onPasteUrlInFoundItem: (pos: number, url: string) => void;
}>({
    name: 'blockKeys',
    addOptions: () => ({ onLink: () => {}, onPasteUrlInFoundItem: () => {} }),
    addKeyboardShortcuts() {
        const move = (dir: -1 | 1) => () => {
            const d = movableDepth(this.editor.state.selection.$from);
            return d === null ? false : moveNode(this.editor, d, dir);
        };
        const moveSection = (dir: -1 | 1) => () => {
            const d = depthOf(this.editor.state.selection.$from, 'section');
            return d === null ? false : moveNode(this.editor, d, dir);
        };
        return {
            'Alt-ArrowUp': move(-1),
            'Alt-ArrowDown': move(1),
            'Alt-Shift-ArrowUp': moveSection(-1),
            'Alt-Shift-ArrowDown': moveSection(1),
            Enter: () =>
                leaveList(this.editor, 'foundItem', 'foundList') ||
                leaveList(this.editor, 'listItem', 'list') ||
                splitFoundItem(this.editor),
            'Mod-k': () => {
                this.options.onLink();
                return true;
            },
        };
    },
    addProseMirrorPlugins() {
        const options = this.options;
        return [
            new Plugin({
                key: new PluginKey('pasteLinks'),
                props: {
                    handlePaste: (view: EditorView, event: ClipboardEvent) => {
                        const text = event.clipboardData?.getData('text/plain');
                        if (!text || !isUrl(text)) return false;
                        const { state } = view;
                        const { $from, empty, from, to } = state.selection;
                        const url = text.trim();
                        // A link pasted over selected text links it.
                        if (!empty) {
                            view.dispatch(
                                state.tr.addMark(
                                    from,
                                    to,
                                    state.schema.marks.link.create({
                                        href: url,
                                    })
                                )
                            );
                            return true;
                        }
                        // A link pasted into an empty found item fills it in.
                        const d = depthOf($from, 'foundItem');
                        if (d !== null) {
                            const item = $from.node(d);
                            if (!item.attrs.url && item.content.size === 0) {
                                options.onPasteUrlInFoundItem(
                                    $from.before(d),
                                    url
                                );
                                return true;
                            }
                        }
                        return false;
                    },
                },
            }),
        ];
    },
});

/** The block at the cursor, for "Edit as TSX". */
const currentBlock = (editor: Editor) => {
    const { $from } = editor.state.selection;
    const d = blockDepth($from);
    if (d === null) return null;
    return { node: $from.node(d), pos: $from.before(d) };
};

export {
    SlashCommand,
    BlockKeys,
    SLASH_ITEMS,
    setTextBlock,
    currentBlock,
    focusFrom,
    blockDepth,
};
export type { SlashItem, SlashState };
