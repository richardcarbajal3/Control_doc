import { FilterX, Check } from "lucide-react";
import { cn } from "@/lib/utils";

interface SlicerFilterProps {
  label?: string;
  options: string[];
  selected: string[];
  onSelectionChange: (next: string[]) => void;
  className?: string;
}

// Segmentación por chips multiselección. Cada chip alterna su estado con un
// clic normal (antes requería Ctrl/Cmd+click, poco descubrible); el chip
// seleccionado muestra un checkmark visible para comunicar el estado.
export function SlicerFilter({ label, options, selected, onSelectionChange, className }: SlicerFilterProps) {
  const toggle = (value: string) => {
    if (selected.includes(value)) {
      onSelectionChange(selected.filter(v => v !== value));
    } else {
      onSelectionChange([...selected, value]);
    }
  };

  return (
    <div className={cn("flex items-center gap-1.5 bg-card border p-1.5 rounded-lg shadow-sm flex-wrap", className)}>
      {label && (
        <span className="text-xs font-medium text-muted-foreground ml-1 mr-0.5">{label}</span>
      )}
      {options.map(option => {
        const isSelected = selected.includes(option);
        return (
          <button
            key={option}
            type="button"
            onClick={() => toggle(option)}
            aria-pressed={isSelected}
            title={option}
            className={cn(
              "inline-flex items-center justify-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors border cursor-pointer whitespace-nowrap",
              isSelected
                ? "bg-primary/15 border-primary text-primary font-semibold shadow-sm"
                : "bg-background border-transparent hover:bg-muted text-foreground"
            )}
          >
            {isSelected && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
            {option}
          </button>
        );
      })}
      {selected.length > 0 && (
        <button
          type="button"
          onClick={() => onSelectionChange([])}
          aria-label={`Limpiar filtro${label ? ` ${label.replace(/:$/, '')}` : ''}`}
          title="Limpiar"
          className="inline-flex items-center justify-center rounded-md p-1 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
        >
          <FilterX className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
