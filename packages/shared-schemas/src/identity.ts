import { z } from 'zod';
export const RoleSchema = z.enum(['breeder', 'admin', 'owner']);
export const IdentitySchema = z.strictObject({
  userId: z.uuid(),
  givenName: z.string().max(200).nullable(),
  familyName: z.string().max(200).nullable(),
  // Bez délkového limitu: tokeny a události čtou i dříve uložené účty. Nové adresy
  // omezuje vstup z OIDC v auth-service (RFC 5321, 254 znaků).
  email: z.email().nullable(),
  roles: z
    .array(RoleSchema)
    .min(1)
    .max(3)
    .refine((values) => new Set(values).size === values.length),
});
export type Identity = z.infer<typeof IdentitySchema>;
export type Role = z.infer<typeof RoleSchema>;
