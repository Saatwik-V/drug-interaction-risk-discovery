import React from 'react';

type Tone = 'plain' | 'gold' | 'steel' | 'plum';

interface TileProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'div' | 'section' | 'article' | 'aside';
  /** A faint coloured light in the top corner. Quiet by default. */
  tone?: Tone;
  /** Lifts a little on hover (use for tiles that are a link or a button, not for reading tiles). */
  lift?: boolean;
}

/**
 * A glass tile: a faint gradient over the page, a hairline border and, with a fine pointer, a glow that follows the
 * cursor (the single delegated handler lives in components/ui/Ambient.tsx). It is only a surface: put the heading
 * and the content inside.
 */
export default function Tile({ as: Tag = 'div', tone = 'plain', lift = false, className = '', ...rest }: TileProps) {
  return <Tag className={`tile tile-${tone}${lift ? ' tile-lift' : ''}${className ? ` ${className}` : ''}`} {...rest} />;
}
