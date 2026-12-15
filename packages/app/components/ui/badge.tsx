import { TextClassContext } from "./text"
import { cn } from "../../lib/utils"
import { cva, type VariantProps } from "class-variance-authority"
import { Platform, View, type HostInstance, type ViewProps } from "react-native"
import { Badge as TronBadge } from "@nyc-tron/ui/components/feedback/Badge"

import { badgeLabel, tronBadgeTone } from "./badge-model"

const badgeVariants = cva(
  cn(
    "border-border group shrink-0 flex-row items-center justify-center gap-1 overflow-hidden rounded-full border px-2 py-0.5",
    Platform.select({
      web: "focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive w-fit whitespace-nowrap transition-[color,box-shadow] focus-visible:ring-[3px] [&>svg]:pointer-events-none [&>svg]:size-3",
    })
  ),
  {
    variants: {
      variant: {
        default: cn(
          "bg-primary border-transparent",
          Platform.select({ web: "[a&]:hover:bg-primary/90" })
        ),
        secondary: cn(
          "bg-secondary border-transparent",
          Platform.select({ web: "[a&]:hover:bg-secondary/90" })
        ),
        destructive: cn(
          "bg-destructive border-transparent",
          Platform.select({ web: "[a&]:hover:bg-destructive/90" })
        ),
        outline: Platform.select({ web: "[a&]:hover:bg-accent [a&]:hover:text-accent-foreground" }),
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

const badgeTextVariants = cva("text-xs font-medium", {
  variants: {
    variant: {
      default: "text-primary-foreground",
      secondary: "text-secondary-foreground",
      // On the danger fill the label takes the on-danger token: white is 3.8:1.
      destructive: "text-destructive-foreground",
      outline: "text-foreground",
    },
  },
  defaultVariants: {
    variant: "default",
  },
})

type BadgeProps = ViewProps &
  React.RefAttributes<HostInstance> & {
    asChild?: boolean
  } & VariantProps<typeof badgeVariants>

/**
 * DVNT's Badge. A plain-text badge in a variant NYC-Tron UI's Badge draws
 * (`secondary`, `outline`, `destructive`) renders Tron's Badge. A badge whose
 * children are elements, or the filled `default` chip, keeps DVNT's chip on
 * the same tokens: Tron's Badge takes one string and has no filled variant.
 * See ./badge-model.
 */
function Badge({ className, variant, asChild: _asChild, children, ...props }: BadgeProps) {
  const resolved = variant ?? "default"
  const tone = tronBadgeTone(resolved)
  const label = badgeLabel(children)

  if (tone !== null && label !== null) {
    const { ref: _ref, ...rest } = props
    return <TronBadge {...rest} label={label} tone={tone} className={className} />
  }

  return (
    <TextClassContext.Provider value={badgeTextVariants({ variant })}>
      <View className={cn(badgeVariants({ variant }), className)} {...props}>
        {children}
      </View>
    </TextClassContext.Provider>
  )
}

export { Badge, badgeTextVariants, badgeVariants }
export type { BadgeProps }
