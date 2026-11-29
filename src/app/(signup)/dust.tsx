'use client';

import { useEffect, useRef } from 'react';

/**
 * Specks of dust that pop in and out over the page, like flecks on an old
 * print or a film reel. Every frame is thrown away and a fresh handful drawn
 * somewhere else, so no speck lasts longer than one frame.
 *
 * It ticks at 8fps, the same rate as the scribble filter's line boil, so the
 * specks and the marks change on the same beat. The specks are currentColor
 * (the ink), so they are dark on paper and light on the black page, like the
 * dot screen. signup.css sets how strong they are.
 *
 * Nothing is drawn when reduced motion is requested, or while the tab is
 * hidden.
 */

const FPS = 8;
/** Average specks per frame on a 1440x900 screen; scaled by area. */
const SPECKS_PER_FRAME = 7;
/** Chance per frame of a hair, a short squiggle instead of a dot. */
const HAIR_CHANCE = 0.06;
const REFERENCE_AREA = 1440 * 900;

const drawFrame = (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number
) => {
    ctx.clearRect(0, 0, width, height);

    // Uneven on purpose: some frames are nearly empty, some busier.
    const area = (width * height) / REFERENCE_AREA;
    const count = Math.round(
        SPECKS_PER_FRAME * area * (0.3 + Math.random() * 1.4)
    );

    for (let i = 0; i < count; i++) {
        // Mostly fine grit, with the odd bigger fleck.
        const big = Math.random() < 0.1;
        const radius = big
            ? 1.5 + Math.random() * 1.5
            : 0.5 + Math.random() * 0.8;
        ctx.globalAlpha = 0.4 + Math.random() * 0.6;
        ctx.beginPath();
        ctx.ellipse(
            Math.random() * width,
            Math.random() * height,
            radius,
            radius * (0.5 + Math.random() * 0.6),
            Math.random() * Math.PI,
            0,
            Math.PI * 2
        );
        ctx.fill();
    }

    if (Math.random() < HAIR_CHANCE) {
        ctx.globalAlpha = 0.7;
        ctx.lineWidth = 0.8;
        let x = Math.random() * width;
        let y = Math.random() * height;
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let i = 0; i < 6; i++) {
            x += Math.random() * 8 - 4;
            y += Math.random() * 8 - 4;
            ctx.lineTo(x, y);
        }
        ctx.stroke();
    }
};

const Dust = () => {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) {
            return;
        }

        const reducedMotion = window.matchMedia(
            '(prefers-reduced-motion: reduce)'
        );
        const colorScheme = window.matchMedia('(prefers-color-scheme: dark)');
        let width = 0;
        let height = 0;
        let timer: number | undefined;

        const resize = () => {
            const ratio = window.devicePixelRatio || 1;
            width = window.innerWidth;
            height = window.innerHeight;
            canvas.width = Math.round(width * ratio);
            canvas.height = Math.round(height * ratio);
            ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
            setInk();
        };

        // Resizing the canvas resets its context, and the ink flips with
        // the colour scheme, so this is re-read after either.
        const setInk = () => {
            const ink = getComputedStyle(canvas).color;
            ctx.fillStyle = ink;
            ctx.strokeStyle = ink;
        };

        const stop = () => {
            window.clearInterval(timer);
            timer = undefined;
            ctx.clearRect(0, 0, width, height);
        };

        const update = () => {
            if (reducedMotion.matches || document.hidden) {
                stop();
            } else if (timer === undefined) {
                timer = window.setInterval(
                    () => drawFrame(ctx, width, height),
                    1000 / FPS
                );
            }
        };

        resize();
        update();
        window.addEventListener('resize', resize);
        document.addEventListener('visibilitychange', update);
        reducedMotion.addEventListener('change', update);
        colorScheme.addEventListener('change', setInk);

        return () => {
            stop();
            window.removeEventListener('resize', resize);
            document.removeEventListener('visibilitychange', update);
            reducedMotion.removeEventListener('change', update);
            colorScheme.removeEventListener('change', setInk);
        };
    }, []);

    return <canvas ref={canvasRef} className="dust" aria-hidden />;
};

export { Dust };
