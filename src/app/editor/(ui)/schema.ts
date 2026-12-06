import { Mark, Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import Document from '@tiptap/extension-document';
import Text from '@tiptap/extension-text';
import {
    FoundItemView,
    QuestionView,
    RawBlockView,
    RawInlineView,
} from '@/app/editor/(ui)/node-views';

/**
 * One node or mark per email component (see `(lib)/model.ts`). Order matters:
 * a new line in a section becomes the first text block listed (Paragraph), and
 * marks nest in the order listed.
 */

const EditionDocument = Document.extend({ content: '(section|rawBlock)+' });

const Section = Node.create({
    name: 'section',
    group: 'top',
    content: 'sectionChild+',
    defining: true,
    parseHTML: () => [{ tag: 'section' }],
    renderHTML: ({ HTMLAttributes }) => [
        'section',
        mergeAttributes(HTMLAttributes, { class: 'ed-section' }),
        0,
    ],
});

const textBlock = (
    name: string,
    tag: string,
    className: string,
    group: string
) =>
    Node.create({
        name,
        group,
        content: 'inline*',
        parseHTML: () => [{ tag: `${tag}.${className}` }, { tag }],
        renderHTML: ({ HTMLAttributes }) => [
            tag,
            mergeAttributes(HTMLAttributes, { class: className }),
            0,
        ],
    });

const Paragraph = textBlock(
    'paragraph',
    'p',
    'ed-paragraph',
    'sectionChild questionChild'
);
const Heading = textBlock('heading', 'h2', 'ed-heading', 'sectionChild');
const Aside = textBlock(
    'aside',
    'div',
    'ed-aside',
    'sectionChild questionChild'
).extend({ parseHTML: () => [{ tag: 'div.ed-aside' }] });

const List = Node.create({
    name: 'list',
    group: 'sectionChild questionChild',
    content: '(listItem|rawBlock)+',
    addAttributes: () => ({
        ordered: {
            default: false,
            parseHTML: (element) => element.tagName === 'OL',
        },
    }),
    parseHTML: () => [{ tag: 'ul' }, { tag: 'ol' }],
    renderHTML: ({ node }) => [
        node.attrs.ordered ? 'ol' : 'ul',
        { class: 'ed-list' },
        0,
    ],
});

const ListItem = Node.create({
    name: 'listItem',
    content: 'inline*',
    defining: true,
    parseHTML: () => [{ tag: 'li' }],
    renderHTML: () => ['li', 0],
});

const FoundList = Node.create({
    name: 'foundList',
    group: 'sectionChild',
    content: '(foundItem|rawBlock)+',
    parseHTML: () => [{ tag: 'div[data-found-list]' }],
    renderHTML: () => [
        'div',
        { 'data-found-list': '', class: 'ed-found-list' },
        0,
    ],
});

const FoundItem = Node.create({
    name: 'foundItem',
    content: 'inline*',
    defining: true,
    addAttributes: () => ({
        url: {
            default: '',
            parseHTML: (element) => element.getAttribute('data-url') ?? '',
        },
        title: {
            default: '',
            parseHTML: (element) => element.getAttribute('data-title') ?? '',
        },
    }),
    parseHTML: () => [{ tag: 'div[data-found-item]' }],
    renderHTML: ({ node }) => [
        'div',
        {
            'data-found-item': '',
            'data-url': node.attrs.url,
            'data-title': node.attrs.title,
        },
        0,
    ],
    addNodeView: () => ReactNodeViewRenderer(FoundItemView),
});

const Question = Node.create({
    name: 'question',
    group: 'sectionChild',
    content: '(questionChild|rawBlock)*',
    defining: true,
    addAttributes: () => ({
        id: {
            default: 0,
            parseHTML: (element) => Number(element.getAttribute('data-id')),
        },
        text: {
            default: '',
            parseHTML: (element) => element.getAttribute('data-text') ?? '',
        },
    }),
    parseHTML: () => [{ tag: 'div[data-question]' }],
    renderHTML: ({ node }) => [
        'div',
        {
            'data-question': '',
            'data-id': node.attrs.id,
            'data-text': node.attrs.text,
        },
        0,
    ],
    addNodeView: () => ReactNodeViewRenderer(QuestionView),
});

/** Any TSX the editor has no node for, kept exactly as written. */
const RawBlock = Node.create({
    name: 'rawBlock',
    group: 'top sectionChild questionChild',
    atom: true,
    selectable: true,
    addAttributes: () => ({
        source: {
            default: '',
            parseHTML: (element) => element.textContent ?? '',
        },
    }),
    parseHTML: () => [{ tag: 'pre[data-raw]', preserveWhitespace: 'full' }],
    renderHTML: ({ node }) => ['pre', { 'data-raw': '' }, node.attrs.source],
    addNodeView: () => ReactNodeViewRenderer(RawBlockView),
});

const RawInline = Node.create({
    name: 'rawInline',
    group: 'inline',
    inline: true,
    atom: true,
    addAttributes: () => ({
        source: {
            default: '',
            parseHTML: (element) => element.textContent ?? '',
        },
    }),
    parseHTML: () => [{ tag: 'code[data-raw-inline]' }],
    renderHTML: ({ node }) => [
        'code',
        { 'data-raw-inline': '' },
        node.attrs.source,
    ],
    addNodeView: () => ReactNodeViewRenderer(RawInlineView),
});

const Link = Mark.create({
    name: 'link',
    inclusive: false,
    addAttributes: () => ({
        href: {
            default: '',
            parseHTML: (element) => element.getAttribute('href') ?? '',
        },
    }),
    parseHTML: () => [{ tag: 'a[href]' }],
    renderHTML: ({ HTMLAttributes }) => [
        'a',
        mergeAttributes(HTMLAttributes, { class: 'ed-link' }),
        0,
    ],
});

const simpleMark = (
    name: string,
    tags: string[],
    render: [string, Record<string, string>],
    shortcut?: string
) =>
    Mark.create({
        name,
        parseHTML: () => tags.map((tag) => ({ tag })),
        renderHTML: () => [...render, 0],
        addKeyboardShortcuts() {
            return shortcut
                ? { [shortcut]: () => this.editor.commands.toggleMark(name) }
                : {};
        },
    });

const Highlight = simpleMark(
    'highlight',
    ['mark'],
    ['mark', { class: 'ed-highlight' }],
    'Mod-Shift-h'
);
const AsideMark = simpleMark(
    'asideMark',
    ['span.ed-aside-inline'],
    ['span', { class: 'ed-aside-inline' }]
);
const Struck = simpleMark(
    'struck',
    ['s', 'del', 'strike'],
    ['s', { class: 'ed-struck' }],
    'Mod-Shift-x'
);
const Em = simpleMark('em', ['em', 'i'], ['em', {}], 'Mod-i');

const SCHEMA_EXTENSIONS = [
    EditionDocument,
    Text,
    Section,
    Paragraph,
    Heading,
    Aside,
    List,
    ListItem,
    FoundList,
    FoundItem,
    Question,
    RawBlock,
    RawInline,
    Link,
    Highlight,
    AsideMark,
    Struck,
    Em,
];

export { SCHEMA_EXTENSIONS };
