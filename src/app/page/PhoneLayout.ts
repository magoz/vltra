// Phone or desktop (the Next app's `use-phone-layout.tsx`): below Tailwind's `lg` (64rem) the
// page lays out for the phone, as one tree, not both behind `lg:hidden`. The root measures it
// before the first paint (`appProps`), so a phone never sees the desktop first; the shell follows
// the window after.

export const phoneQuery = '(max-width: 1023.98px)'
