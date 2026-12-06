'use client';

import { useState } from 'react';
import { NodeViewContent, NodeViewProps, NodeViewWrapper } from '@tiptap/react';
import { fetchTitle, sourceToNodes } from '@/app/editor/actions';

const isUrl = (text: string) => /^https?:\/\/\S+$/.test(text.trim());

/** Fills in an empty title from the page the link points to. */
const fillTitle = async (
    url: string,
    props: Pick<NodeViewProps, 'node' | 'updateAttributes'>
) => {
    if (!isUrl(url) || props.node.attrs.title) return;
    const title = await fetchTitle(url.trim());
    if (title) props.updateAttributes({ title });
};

const FoundItemView = (props: NodeViewProps) => {
    const { node, updateAttributes } = props;
    return (
        <NodeViewWrapper className="ed-found-item">
            <div contentEditable={false} className="ed-found-fields">
                <input
                    className="ed-found-title"
                    value={node.attrs.title}
                    placeholder="Title"
                    onChange={(e) =>
                        updateAttributes({ title: e.target.value })
                    }
                />
                <input
                    className="ed-found-url"
                    value={node.attrs.url}
                    placeholder="Paste a link (fills in the title)"
                    onChange={(e) => updateAttributes({ url: e.target.value })}
                    onPaste={(e) => {
                        const text = e.clipboardData.getData('text/plain');
                        void fillTitle(text, props);
                    }}
                    onBlur={(e) => void fillTitle(e.target.value, props)}
                />
            </div>
            <NodeViewContent as="div" className="ed-found-body" />
        </NodeViewWrapper>
    );
};

const QuestionView = ({ node, updateAttributes }: NodeViewProps) => {
    return (
        <NodeViewWrapper className="ed-question">
            <div contentEditable={false} className="ed-question-fields">
                <label className="ed-question-id">
                    WDYT id
                    <input
                        type="number"
                        value={node.attrs.id || ''}
                        placeholder="1141"
                        onChange={(e) =>
                            updateAttributes({ id: Number(e.target.value) })
                        }
                    />
                </label>
                <textarea
                    className="ed-question-text"
                    rows={1}
                    value={node.attrs.text}
                    placeholder="The question"
                    onChange={(e) => updateAttributes({ text: e.target.value })}
                />
            </div>
            <NodeViewContent as="div" className="ed-question-answer" />
            <div contentEditable={false} className="ed-question-link">
                <span className="ed-link">What&apos;s your answer?</span>
            </div>
        </NodeViewWrapper>
    );
};

const RawBlockView = (props: NodeViewProps) => {
    const { node, updateAttributes, editor, getPos, selected } = props;
    const [message, setMessage] = useState<string | null>(null);
    const source: string = node.attrs.source;

    const backToEditor = async () => {
        const pos = getPos();
        if (typeof pos !== 'number') return;
        const parentType = editor.state.doc.resolve(pos).parent.type.name;
        const result = await sourceToNodes(source, parentType);
        if (!result.ok) {
            setMessage(result.message);
            return;
        }
        if (result.nodes.every((n) => n.type === 'rawBlock')) {
            setMessage(
                'The editor has no blocks for this code, so it stays as TSX.'
            );
            return;
        }
        editor
            .chain()
            .insertContentAt(
                { from: pos, to: pos + node.nodeSize },
                result.nodes
            )
            .focus()
            .run();
    };

    return (
        <NodeViewWrapper
            className={`ed-raw${selected ? ' is-selected' : ''}`}
            contentEditable={false}
        >
            <div className="ed-raw-bar">
                <span>TSX</span>
                <button type="button" onClick={backToEditor}>
                    Back to editor
                </button>
            </div>
            <textarea
                spellCheck={false}
                value={source}
                rows={Math.max(2, source.split('\n').length)}
                placeholder="<Paragraph>…</Paragraph>"
                onChange={(e) => {
                    setMessage(null);
                    updateAttributes({ source: e.target.value });
                }}
            />
            {message && <div className="ed-raw-message">{message}</div>}
        </NodeViewWrapper>
    );
};

const RawInlineView = ({ node, updateAttributes }: NodeViewProps) => {
    return (
        <NodeViewWrapper
            as="span"
            className="ed-raw-inline"
            title="TSX the editor can't show. Click to edit."
            onClick={() => {
                const next = window.prompt('TSX', node.attrs.source);
                if (next !== null) updateAttributes({ source: next });
            }}
        >
            {node.attrs.source}
        </NodeViewWrapper>
    );
};

export { FoundItemView, QuestionView, RawBlockView, RawInlineView, isUrl };
