'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import {
    Dropcursor,
    Gapcursor,
    Placeholder,
    UndoRedo,
} from '@tiptap/extensions';
import {
    blockToSource,
    fetchTitle,
    getEditionHash,
    loadEdition,
    saveEdition,
} from '@/app/editor/actions';
import type { EditionPayload, LoadedEdition } from '@/app/editor/(lib)/model';
import { SCHEMA_EXTENSIONS } from '@/app/editor/(ui)/schema';
import {
    BlockKeys,
    SlashCommand,
    SlashState,
    currentBlock,
    setTextBlock,
} from '@/app/editor/(ui)/commands';

type Status =
    | { kind: 'saved' }
    | { kind: 'unsaved' }
    | { kind: 'saving' }
    | { kind: 'error'; message: string };

const PLACEHOLDERS: Record<string, string> = {
    paragraph: 'Type, or / for blocks',
    heading: 'Heading',
    aside: 'Aside',
    listItem: 'List item',
    foundItem: "Why it's interesting",
};

const stashKey = (n: number) => `bulletin-editor-stash-${n}`;

const SAVE_DELAY_MS = 400;
const POLL_MS = 1500;

interface Props {
    editions: number[];
    initial: LoadedEdition;
}

const EditorApp = ({ editions, initial }: Props) => {
    const n = initial.number;
    const [vibe, setVibe] = useState(initial.vibe);
    const [colors, setColors] = useState(initial.colors);
    const [status, setStatus] = useState<Status>({ kind: 'saved' });
    const [notice, setNotice] = useState<string | null>(null);
    const [stash, setStash] = useState<EditionPayload | null>(null);
    const [slash, setSlash] = useState<SlashState | null>(null);
    const [link, setLink] = useState<string | null>(null);

    const meta = useRef({ vibe: initial.vibe, colors: initial.colors });
    const hash = useRef(initial.hash);
    const pending = useRef(false);
    const saving = useRef(false);
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const editorRef = useRef<Editor | null>(null);
    const frame = useRef<HTMLIFrameElement>(null);
    const lastHtml = useRef('');
    const linkInput = useRef<HTMLInputElement>(null);

    // ---- Preview -------------------------------------------------------

    const refreshPreview = useCallback(
        async (attempt = 0) => {
            const response = await fetch(
                `/preview?edition=${n}&t=${Date.now()}`
            );
            const html = await response.text();
            // Next may not have recompiled the file yet: try again shortly.
            if (html === lastHtml.current && attempt > 0 && attempt < 5) {
                setTimeout(() => void refreshPreview(attempt + 1), 300);
                return;
            }
            lastHtml.current = html;
            const iframe = frame.current;
            if (!iframe) return;
            const scroll = iframe.contentWindow?.scrollY ?? 0;
            iframe.onload = () => iframe.contentWindow?.scrollTo(0, scroll);
            iframe.srcdoc = html.replace(
                '<head>',
                '<head><base target="_blank">'
            );
        },
        [n]
    );

    // ---- Loading and saving -------------------------------------------

    const apply = useCallback((loaded: LoadedEdition) => {
        const editor = editorRef.current;
        hash.current = loaded.hash;
        meta.current = { vibe: loaded.vibe, colors: loaded.colors };
        setVibe(loaded.vibe);
        setColors(loaded.colors);
        if (!editor) return;
        const { from } = editor.state.selection;
        editor.commands.setContent(loaded.doc, { emitUpdate: false });
        const max = editor.state.doc.content.size;
        const tr = editor.state.tr.setSelection(
            TextSelection.near(editor.state.doc.resolve(Math.min(from, max)))
        );
        editor.view.dispatch(tr.setMeta('addToHistory', false));
    }, []);

    const flush = useCallback(async () => {
        if (saving.current || !pending.current || !editorRef.current) return;
        pending.current = false;
        saving.current = true;
        setStatus({ kind: 'saving' });
        const mine: EditionPayload = {
            // ProseMirror attrs have no prototype, which server actions
            // can't serialise: copy through JSON.
            doc: JSON.parse(JSON.stringify(editorRef.current.getJSON())),
            vibe: meta.current.vibe,
            colors: meta.current.colors,
        };
        const result = await saveEdition(n, mine, hash.current);
        saving.current = false;
        if (result.ok) {
            hash.current = result.hash;
            setStatus({ kind: pending.current ? 'unsaved' : 'saved' });
            if (result.changed) void refreshPreview(1);
        } else if (result.reason === 'conflict') {
            // The file changed on disk under us: the file wins, but keep ours.
            localStorage.setItem(stashKey(n), JSON.stringify(mine));
            setStash(mine);
            pending.current = false;
            apply(result.current);
            setStatus({ kind: 'saved' });
            void refreshPreview(1);
        } else {
            setStatus({ kind: 'error', message: result.message });
        }
        if (pending.current) void flush();
    }, [n, apply, refreshPreview]);

    const schedule = useCallback(() => {
        pending.current = true;
        setStatus({ kind: 'unsaved' });
        clearTimeout(timer.current);
        timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    }, [flush]);

    // Pick up edits made to the file elsewhere, like in your code editor.
    useEffect(() => {
        const id = setInterval(async () => {
            if (pending.current || saving.current) return;
            const onDisk = await getEditionHash(n);
            if (onDisk === hash.current || pending.current || saving.current) {
                return;
            }
            const loaded = await loadEdition(n);
            if (pending.current || saving.current) return;
            apply(loaded);
            setNotice('Reloaded: the file changed on disk.');
            void refreshPreview(1);
        }, POLL_MS);
        return () => clearInterval(id);
    }, [n, apply, refreshPreview]);

    useEffect(() => {
        void refreshPreview();
        const saved = localStorage.getItem(stashKey(n));
        if (saved) setStash(JSON.parse(saved));
    }, [n, refreshPreview]);

    useEffect(() => {
        const warn = (event: BeforeUnloadEvent) => {
            if (pending.current || saving.current) event.preventDefault();
        };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, []);

    useEffect(() => {
        if (!notice) return;
        const id = setTimeout(() => setNotice(null), 4000);
        return () => clearTimeout(id);
    }, [notice]);

    // ---- Editor --------------------------------------------------------

    const openLink = useRef(() => {});
    openLink.current = () => {
        const editor = editorRef.current;
        if (!editor) return;
        setLink(editor.getAttributes('link').href ?? '');
        setTimeout(() => linkInput.current?.focus(), 0);
    };

    const editor = useEditor({
        immediatelyRender: false,
        content: initial.doc,
        extensions: [
            ...SCHEMA_EXTENSIONS,
            UndoRedo,
            Dropcursor,
            Gapcursor,
            Placeholder.configure({
                includeChildren: true,
                placeholder: ({ node }) => PLACEHOLDERS[node.type.name] ?? '',
            }),
            SlashCommand.configure({ onChange: setSlash }),
            BlockKeys.configure({
                onLink: () => openLink.current(),
                onPasteUrlInFoundItem: (pos, url) => {
                    const editor = editorRef.current;
                    if (!editor) return;
                    const item = editor.state.doc.nodeAt(pos);
                    if (!item) return;
                    editor.view.dispatch(
                        editor.state.tr.setNodeMarkup(pos, undefined, {
                            ...item.attrs,
                            url,
                        })
                    );
                    void fetchTitle(url).then((title) => {
                        const now = editor.state.doc.nodeAt(pos);
                        if (!title || !now || now.attrs.url !== url) return;
                        if (now.attrs.title) return;
                        editor.view.dispatch(
                            editor.state.tr.setNodeMarkup(pos, undefined, {
                                ...now.attrs,
                                title,
                            })
                        );
                    });
                },
            }),
        ],
        editorProps: { attributes: { class: 'ed-doc', spellcheck: 'true' } },
        onUpdate: () => schedule(),
    });
    editorRef.current = editor;

    const active = useEditorState({
        editor,
        selector: ({ editor }) => {
            if (!editor) return null;
            const block = currentBlock(editor)?.node.type.name;
            return {
                block,
                em: editor.isActive('em'),
                struck: editor.isActive('struck'),
                highlight: editor.isActive('highlight'),
                asideMark: editor.isActive('asideMark'),
                link: editor.isActive('link'),
                canUndo: editor.can().undo(),
                canRedo: editor.can().redo(),
            };
        },
    });

    const toggle = (mark: string) => () =>
        editor?.chain().focus().toggleMark(mark).run();

    const applyLink = () => {
        if (!editor || link === null) return;
        const href = link.trim();
        const chain = editor.chain().focus().extendMarkRange('link');
        if (!href) chain.unsetMark('link').run();
        else if (editor.state.selection.empty && !editor.isActive('link')) {
            chain
                .insertContent({
                    type: 'text',
                    text: href,
                    marks: [{ type: 'link', attrs: { href } }],
                })
                .run();
        } else chain.setMark('link', { href }).run();
        setLink(null);
    };

    const editAsTsx = async () => {
        if (!editor) return;
        const block = currentBlock(editor);
        if (!block || block.node.type.name === 'rawBlock') return;
        const source = await blockToSource(
            JSON.parse(JSON.stringify(block.node.toJSON()))
        );
        editor
            .chain()
            .insertContentAt(
                { from: block.pos, to: block.pos + block.node.nodeSize },
                { type: 'rawBlock', attrs: { source } }
            )
            .setNodeSelection(block.pos)
            .run();
    };

    // ---- Meta ------------------------------------------------------------

    const updateMeta = (next: { vibe?: string; colors?: string[] }) => {
        meta.current = { ...meta.current, ...next };
        if (next.vibe !== undefined) setVibe(next.vibe);
        if (next.colors) setColors(next.colors);
        schedule();
    };

    const restoreStash = () => {
        if (!stash || !editor) return;
        editor.commands.setContent(stash.doc, { emitUpdate: false });
        updateMeta({ vibe: stash.vibe, colors: stash.colors });
        localStorage.removeItem(stashKey(n));
        setStash(null);
    };

    const dismissStash = () => {
        localStorage.removeItem(stashKey(n));
        setStash(null);
    };

    // ---- Render ----------------------------------------------------------

    const statusText =
        status.kind === 'saved'
            ? `Saved to ${initial.file}`
            : status.kind === 'saving'
              ? 'Saving…'
              : status.kind === 'unsaved'
                ? 'Unsaved'
                : status.message;

    return (
        <div className="ed-app">
            <div className="ed-pane ed-pane-edit">
                <header className="ed-top">
                    <div className="ed-top-row">
                        <select
                            value={n}
                            onChange={async (e) => {
                                await flush();
                                window.location.assign(
                                    `/editor?edition=${e.target.value}`
                                );
                            }}
                        >
                            {editions.map((number) => (
                                <option key={number} value={number}>
                                    Edition {number}
                                </option>
                            ))}
                        </select>
                        <span
                            className={`ed-status ed-status-${status.kind}`}
                            title={statusText}
                        >
                            {statusText}
                        </span>
                    </div>
                    <div className="ed-meta">
                        <label className="ed-vibe">
                            <span>Vibe</span>
                            <input
                                value={vibe}
                                placeholder="A few words under the masthead"
                                onChange={(e) =>
                                    updateMeta({ vibe: e.target.value })
                                }
                            />
                        </label>
                        <div className="ed-colors">
                            <span>Colours</span>
                            {colors.map((color, i) => (
                                <span key={i} className="ed-color">
                                    <input
                                        type="color"
                                        value={color}
                                        title={color}
                                        onChange={(e) => {
                                            const next = [...colors];
                                            next[i] =
                                                e.target.value.toUpperCase();
                                            updateMeta({ colors: next });
                                        }}
                                    />
                                    {colors.length > 1 && (
                                        <button
                                            type="button"
                                            title="Remove"
                                            onClick={() =>
                                                updateMeta({
                                                    colors: colors.filter(
                                                        (_, j) => j !== i
                                                    ),
                                                })
                                            }
                                        >
                                            ×
                                        </button>
                                    )}
                                </span>
                            ))}
                            {colors.length < 4 && (
                                <button
                                    type="button"
                                    className="ed-color-add"
                                    onClick={() =>
                                        updateMeta({
                                            colors: [
                                                ...colors,
                                                colors[colors.length - 1] ??
                                                    '#FF8787',
                                            ],
                                        })
                                    }
                                >
                                    +
                                </button>
                            )}
                            <span
                                className="ed-gradient"
                                style={{
                                    background: `linear-gradient(90deg, ${
                                        colors.length > 1
                                            ? colors.join(', ')
                                            : `${colors[0]}, ${colors[0]}`
                                    })`,
                                }}
                            />
                        </div>
                    </div>
                    <div className="ed-toolbar">
                        <ToolButton
                            on={active?.block === 'paragraph'}
                            onClick={() =>
                                editor && setTextBlock(editor, 'paragraph')
                            }
                        >
                            Paragraph
                        </ToolButton>
                        <ToolButton
                            on={active?.block === 'heading'}
                            onClick={() =>
                                editor && setTextBlock(editor, 'heading')
                            }
                        >
                            Heading
                        </ToolButton>
                        <ToolButton
                            on={active?.block === 'aside'}
                            onClick={() =>
                                editor && setTextBlock(editor, 'aside')
                            }
                        >
                            Aside
                        </ToolButton>
                        <span className="ed-sep" />
                        <ToolButton
                            on={active?.em}
                            onClick={toggle('em')}
                            title="Em (⌘I)"
                        >
                            <em>Em</em>
                        </ToolButton>
                        <ToolButton
                            on={active?.struck}
                            onClick={toggle('struck')}
                            title="Struck (⌘⇧X)"
                        >
                            <s>Struck</s>
                        </ToolButton>
                        <ToolButton
                            on={active?.highlight}
                            onClick={toggle('highlight')}
                            title="Highlight (⌘⇧H)"
                        >
                            <mark className="ed-highlight">Highlight</mark>
                        </ToolButton>
                        <ToolButton
                            on={active?.asideMark}
                            onClick={toggle('asideMark')}
                            title="Small muted text inside a line"
                        >
                            <small>aside</small>
                        </ToolButton>
                        <ToolButton
                            on={active?.link}
                            onClick={() => openLink.current()}
                            title="Link (⌘K)"
                        >
                            Link
                        </ToolButton>
                        <span className="ed-sep" />
                        <ToolButton
                            onClick={editAsTsx}
                            title="Edit the block at the cursor as code"
                        >
                            {'</>'} TSX
                        </ToolButton>
                        <span className="ed-sep" />
                        <ToolButton
                            disabled={!active?.canUndo}
                            onClick={() => editor?.chain().focus().undo().run()}
                            title="Undo (⌘Z)"
                        >
                            ↶
                        </ToolButton>
                        <ToolButton
                            disabled={!active?.canRedo}
                            onClick={() => editor?.chain().focus().redo().run()}
                            title="Redo (⌘⇧Z)"
                        >
                            ↷
                        </ToolButton>
                    </div>
                    {link !== null && (
                        <form
                            className="ed-link-form"
                            onSubmit={(e) => {
                                e.preventDefault();
                                applyLink();
                            }}
                        >
                            <input
                                ref={linkInput}
                                value={link}
                                placeholder="https://… (empty removes the link)"
                                onChange={(e) => setLink(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                        setLink(null);
                                        editor?.commands.focus();
                                    }
                                }}
                            />
                            <button type="submit">Apply</button>
                        </form>
                    )}
                    {stash && (
                        <div className="ed-banner">
                            The file changed on disk while you were typing, so
                            the editor loaded the file. Your version is kept
                            here.
                            <button type="button" onClick={restoreStash}>
                                Use my version
                            </button>
                            <button type="button" onClick={dismissStash}>
                                Discard it
                            </button>
                        </div>
                    )}
                    {notice && <div className="ed-notice">{notice}</div>}
                </header>
                <div className="ed-page">
                    <EditorContent editor={editor} />
                </div>
                <footer className="ed-help">
                    / blocks · ⌘K link · ⌥↑↓ move block · ⌥⇧↑↓ move section ·
                    Enter on an empty last item leaves the list
                </footer>
            </div>
            <div className="ed-pane ed-pane-preview">
                <iframe ref={frame} title="Preview" />
            </div>
            {slash && slash.items.length > 0 && slash.rect && (
                <div
                    className="ed-slash"
                    style={{
                        left: slash.rect.left,
                        top: slash.rect.bottom + 6,
                    }}
                >
                    {slash.items.map((item, i) => (
                        <button
                            key={item.title}
                            type="button"
                            className={i === slash.index ? 'is-on' : ''}
                            onMouseDown={(e) => {
                                e.preventDefault();
                                slash.choose(item);
                            }}
                        >
                            <strong>{item.title}</strong>
                            <span>{item.hint}</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};

const ToolButton = ({
    on,
    disabled,
    onClick,
    title,
    children,
}: {
    on?: boolean;
    disabled?: boolean;
    onClick: () => void;
    title?: string;
    children: React.ReactNode;
}) => (
    <button
        type="button"
        className={`ed-tool${on ? ' is-on' : ''}`}
        disabled={disabled}
        title={title}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
    >
        {children}
    </button>
);

export { EditorApp };
