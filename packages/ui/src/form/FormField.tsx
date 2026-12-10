import type { ReactNode } from "react";
import { View } from "react-native";
import { Field, HelperText } from "@nyc-tron/ui/components/forms/Field";

import { formFieldShape } from "../overlay-model";

export interface FormFieldProps {
  label?: string;
  description?: string;
  error?: string;
  required?: boolean;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}

/**
 * Native form field: label, control, then description or error. Rendered by
 * NYC-Tron UI's Field, which says "required" aloud instead of relying on the
 * asterisk and announces an error when it appears.
 *
 * PLATFORM BEHAVIOR: iOS and Android only. Web resolves `FormField.web.tsx`.
 *
 * NOT wired: the label is not tied to the control for assistive tech. Tron's
 * Field does that through a render prop that hands the control its ids, and
 * this component takes plain children. `htmlFor` is a web prop and is ignored.
 */
export function FormField({
  label,
  description,
  error,
  required,
  children,
  className,
}: FormFieldProps) {
  if (formFieldShape(label) === "tron-field" && label) {
    return (
      <Field
        label={label}
        description={description}
        error={error}
        required={required}
        className={className}
      >
        {children}
      </Field>
    );
  }

  return (
    <View className={["gap-1.5", className].filter(Boolean).join(" ")}>
      {children}
      {error ? (
        <HelperText tone="error">{error}</HelperText>
      ) : description ? (
        <HelperText>{description}</HelperText>
      ) : null}
    </View>
  );
}
