import React, { useState } from 'react';

/**
 * A <select> that draws only its chosen option until the pointer or the keyboard reaches it, then all of them.
 *
 * The tables put a status and an owner list on every row: a page of 100 leads drew 5,695 <option> elements, and rendering them was most of
 * the 4.6 s the leads and online-clients screens took to open on the lab (18 Nov 2026). Hovering, focusing or touching the select fills it
 * before it opens, so the person sees the whole list as before.
 */
export function LazySelect({ children, value, onPointerEnter, onFocus, onTouchStart, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  const [armed, setArmed] = useState(false);
  const arm = () => { if (!armed) setArmed(true); };
  const options = armed ? children : React.Children.toArray(children).filter(child =>
    React.isValidElement<{ value?: unknown }>(child) && child.type === 'option' && String(child.props.value ?? '') === String(value ?? ''));
  return (
    <select
      {...rest}
      value={value}
      onPointerEnter={event => { arm(); onPointerEnter?.(event); }}
      onFocus={event => { arm(); onFocus?.(event); }}
      onTouchStart={event => { arm(); onTouchStart?.(event); }}
    >
      {options}
    </select>
  );
}
