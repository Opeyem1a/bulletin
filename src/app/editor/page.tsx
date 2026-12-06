import { notFound } from 'next/navigation';
import { EditorApp } from '@/app/editor/(ui)/editor-app';
import './(ui)/editor.css';

export const dynamic = 'force-dynamic';

/**
 * A visual editor for editions: `/editor` opens the latest, `/editor?edition=11`
 * a specific one. Every change is written to the edition's .tsx file as you
 * type, and the preview beside it re-renders from that file.
 *
 * Local only, like /preview.
 */
export default async function EditorPage({
    searchParams,
}: {
    searchParams: Promise<{ edition?: string }>;
}) {
    if (process.env.NODE_ENV === 'production') notFound();

    const { listEditions, loadEditionFile } = await import(
        '@/app/editor/(lib)/edition-file'
    );
    const editions = await listEditions();
    const param = (await searchParams).edition;
    const number = param ? Number(param) : editions[editions.length - 1];
    if (!editions.includes(number)) notFound();

    return (
        <EditorApp
            key={number}
            editions={editions}
            initial={await loadEditionFile(number)}
        />
    );
}
