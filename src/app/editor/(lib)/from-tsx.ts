import type * as TS from 'typescript';
import {
    AttrKind,
    BLOCKS,
    DocMark,
    DocNode,
    MARKS,
    allowedChildren,
} from '@/app/editor/(lib)/model';

/**
 * TSX to editor JSON, with the TypeScript compiler's parser. Anything the
 * editor has no node for (an unknown component, an expression, a comment)
 * becomes a raw node holding its exact source, so nothing is lost.
 */

type Ts = typeof TS;

/** Placeholder content for nodes that must not be empty. */
const FILLER: Record<string, DocNode> = {
    section: { type: 'paragraph' },
    list: { type: 'listItem' },
    foundList: { type: 'foundItem', attrs: { url: '', title: '' } },
};

const ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
};

const decodeEntities = (text: string) =>
    text.replace(/&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, (whole, code) => {
        if (code[0] === '#') {
            const n =
                code[1].toLowerCase() === 'x'
                    ? parseInt(code.slice(2), 16)
                    : parseInt(code.slice(1), 10);
            return String.fromCodePoint(n);
        }
        return ENTITIES[code.toLowerCase()] ?? whole;
    });

/** React's rule for whitespace in JSX text. */
const jsxText = (raw: string) => {
    const lines = raw.split(/\r\n|\n|\r/);
    if (lines.length === 1) return decodeEntities(raw);
    return decodeEntities(
        lines
            .map((line, i) => {
                let s = line.replace(/\t/g, ' ');
                if (i > 0) s = s.replace(/^ +/, '');
                if (i < lines.length - 1) s = s.replace(/ +$/, '');
                return s;
            })
            .filter(Boolean)
            .join(' ')
    );
};

type JsxChild = TS.JsxChild;
type JsxNode = TS.JsxElement | TS.JsxSelfClosingElement;

class Converter {
    constructor(
        private ts: Ts,
        private sf: TS.SourceFile
    ) {}

    private source(node: TS.Node) {
        return node.getText(this.sf);
    }

    private tagName(node: JsxNode) {
        const open = this.ts.isJsxElement(node) ? node.openingElement : node;
        return open.tagName.getText(this.sf);
    }

    /** The element's attributes, or null if any is not a plain literal. */
    private readAttrs(node: JsxNode, spec: Record<string, AttrKind>) {
        const ts = this.ts;
        const open = ts.isJsxElement(node) ? node.openingElement : node;
        const attrs: Record<string, unknown> = {};
        for (const prop of open.attributes.properties) {
            if (!ts.isJsxAttribute(prop)) return null;
            const name = prop.name.getText(this.sf);
            const kind = spec[name];
            if (!kind) return null;
            const init = prop.initializer;
            let value: unknown;
            if (!init) value = true;
            else if (ts.isStringLiteral(init))
                value = decodeEntities(init.text);
            else if (ts.isJsxExpression(init) && init.expression) {
                const e = init.expression;
                if (ts.isNumericLiteral(e)) value = Number(e.text);
                else if (ts.isStringLiteralLike(e)) value = e.text;
                else if (e.kind === ts.SyntaxKind.TrueKeyword) value = true;
                else if (e.kind === ts.SyntaxKind.FalseKeyword) value = false;
                else return null;
            } else return null;
            if (kind !== typeof value) return null;
            attrs[name] = value;
        }
        for (const [name, kind] of Object.entries(spec)) {
            if (!(name in attrs)) {
                if (kind !== 'boolean') return null;
                attrs[name] = false;
            }
        }
        return attrs;
    }

    private children(node: JsxNode | TS.JsxFragment): readonly JsxChild[] {
        if (this.ts.isJsxSelfClosingElement(node)) return [];
        return node.children;
    }

    /** Children of a node that holds blocks. */
    blocks(children: readonly JsxChild[], parentType: string): DocNode[] {
        const ts = this.ts;
        const allowed = allowedChildren(parentType);
        const out: DocNode[] = [];
        const raw = (node: TS.Node) =>
            out.push({
                type: 'rawBlock',
                attrs: { source: this.source(node) },
            });
        for (const child of children) {
            if (ts.isJsxText(child)) {
                if (child.text.trim()) raw(child);
                continue;
            }
            if (ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child)) {
                const spec = BLOCKS[this.tagName(child)];
                const attrs = spec && this.readAttrs(child, spec.attrs);
                if (!spec || !attrs || !allowed.includes(spec.type)) {
                    raw(child);
                    continue;
                }
                const kids = this.children(child);
                const content =
                    spec.holds === 'inline'
                        ? this.inline(kids, [])
                        : this.blocks(kids, spec.type);
                if (content === null) {
                    raw(child);
                    continue;
                }
                if (!content.length && FILLER[spec.type]) {
                    content.push(FILLER[spec.type]);
                }
                const node: DocNode = { type: spec.type };
                if (Object.keys(spec.attrs).length) node.attrs = attrs;
                if (content.length) node.content = content;
                out.push(node);
                continue;
            }
            raw(child);
        }
        return out;
    }

    /** Children of a text block: text, marks, and raw inline atoms. */
    inline(children: readonly JsxChild[], marks: DocMark[]): DocNode[] | null {
        const ts = this.ts;
        const out: DocNode[] = [];
        const text = (value: string) => {
            if (!value) return;
            const prev = out[out.length - 1];
            if (
                prev?.type === 'text' &&
                JSON.stringify(prev.marks ?? []) === JSON.stringify(marks)
            ) {
                prev.text += value;
                return;
            }
            const node: DocNode = { type: 'text', text: value };
            if (marks.length) node.marks = marks;
            out.push(node);
        };
        const raw = (node: TS.Node) => {
            const atom: DocNode = {
                type: 'rawInline',
                attrs: { source: this.source(node) },
            };
            if (marks.length) atom.marks = marks;
            out.push(atom);
        };
        for (const child of children) {
            if (ts.isJsxText(child)) {
                text(jsxText(child.text));
            } else if (ts.isJsxExpression(child)) {
                if (
                    child.expression &&
                    ts.isStringLiteralLike(child.expression)
                )
                    text(child.expression.text);
                else raw(child);
            } else if (
                ts.isJsxElement(child) ||
                ts.isJsxSelfClosingElement(child)
            ) {
                const spec = MARKS[this.tagName(child)];
                const attrs = spec && this.readAttrs(child, spec.attrs);
                if (!spec || !attrs) {
                    raw(child);
                    continue;
                }
                const mark: DocMark = { type: spec.type };
                if (Object.keys(spec.attrs).length) mark.attrs = attrs;
                const inner = this.inline(this.children(child), [
                    ...marks,
                    mark,
                ]);
                if (!inner) return null;
                for (const node of inner) {
                    if (node.type === 'text') {
                        const prev = out[out.length - 1];
                        if (
                            prev?.type === 'text' &&
                            JSON.stringify(prev.marks ?? []) ===
                                JSON.stringify(node.marks ?? [])
                        ) {
                            prev.text = (prev.text ?? '') + (node.text ?? '');
                            continue;
                        }
                    }
                    out.push(node);
                }
            } else {
                raw(child);
            }
        }
        return out;
    }
}

const parseTsx = (ts: Ts, file: string, source: string) =>
    ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX
    );

/** The JSX of an expression, unwrapping parentheses. */
const unwrap = (ts: Ts, expr: TS.Expression): TS.Expression =>
    ts.isParenthesizedExpression(expr) ? unwrap(ts, expr.expression) : expr;

/** Children of a fragment, or the element itself as the only child. */
const topChildren = (ts: Ts, expr: TS.Expression): readonly JsxChild[] => {
    if (ts.isJsxFragment(expr)) return expr.children;
    if (ts.isJsxElement(expr) || ts.isJsxSelfClosingElement(expr)) {
        return [expr];
    }
    return [];
};

/** The `content` JSX of an edition file, as an editor doc. */
const contentToDoc = (
    ts: Ts,
    sf: TS.SourceFile,
    content: TS.Expression
): DocNode => {
    const converter = new Converter(ts, sf);
    const expr = unwrap(ts, content);
    let blocks: DocNode[];
    if (ts.isJsxFragment(expr) || ts.isJsxElement(expr)) {
        blocks = converter.blocks(topChildren(ts, expr), 'doc');
    } else {
        blocks = [{ type: 'rawBlock', attrs: { source: expr.getText(sf) } }];
    }
    if (!blocks.length) {
        blocks.push({ type: 'section', content: [{ type: 'paragraph' }] });
    }
    return { type: 'doc', content: blocks };
};

/**
 * A snippet of TSX (from a code block the author edited) as nodes for the
 * given parent. Throws on a syntax error.
 */
const snippetToNodes = (
    ts: Ts,
    source: string,
    parentType: string
): DocNode[] => {
    const wrapped = `const x = (<>${source}</>);`;
    const sf = parseTsx(ts, 'snippet.tsx', wrapped);
    const diagnostics = (
        sf as unknown as { parseDiagnostics?: TS.Diagnostic[] }
    ).parseDiagnostics;
    if (diagnostics?.length) {
        throw new Error(
            ts.flattenDiagnosticMessageText(diagnostics[0].messageText, '\n')
        );
    }
    const statement = sf.statements[0] as TS.VariableStatement;
    const init = statement.declarationList.declarations[0].initializer!;
    const fragment = unwrap(ts, init);
    return new Converter(ts, sf).blocks(topChildren(ts, fragment), parentType);
};

export { parseTsx, contentToDoc, snippetToNodes, unwrap };
