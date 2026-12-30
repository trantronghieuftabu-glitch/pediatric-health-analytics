import { SearchableCombobox } from "./SearchableCombobox";
import type { ComponentProps } from "react";

type MultiProps = Extract<ComponentProps<typeof SearchableCombobox>, { multiple: true }>;

export function SearchableMultiSelect(props: Omit<MultiProps, "multiple">) {
  return <SearchableCombobox {...props} multiple />;
}
