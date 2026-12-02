export default function CustomSelect({ children, className = "", variant = "light", ...props }) {
  const variantClass = variant === "dark"
    ? "border border-white/10 bg-white/10 text-white [&>option]:text-slate-900"
    : "";
  return (
    <select {...props} className={`${variantClass} ${className}`.trim()}>
      {children}
    </select>
  );
}
