/** The Arch. Hide the mark from screen readers when the name is already visible. */
export function Logo({
  className,
  reversed = false,
  decorative = false,
}: {
  className?: string;
  reversed?: boolean;
  decorative?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      className={className}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : "Seneschal"}
      aria-hidden={decorative || undefined}
    >
      <path
        fill={reversed ? "#f8f7f5" : "#16263f"}
        d="M8 92V46C8 23 25 15 50 3c25 12 42 20 42 43v46H74V47c0-13-7-19-24-28-17 9-24 15-24 28v45z"
      />
      <path fill={reversed ? "#dfbf82" : "#af8245"} d="M34 49l32-16v49L34 98z" />
    </svg>
  );
}
