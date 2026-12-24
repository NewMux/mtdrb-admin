import React from "react";

/** A table that scrolls by itself on a phone. `minWidth` is a class, e.g. "min-w-[18rem]". */
export default function TableFrame({ minWidth, children }: { minWidth: string; children: React.ReactNode }) {
  return (
    <div className="relative overflow-x-auto">
      <table className={`w-full ${minWidth} text-sm`}>{children}</table>
    </div>
  );
}
