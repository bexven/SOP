-- Image Designers can add products, see Research and edit the details of products they are assigned to.
-- Data only (no schema change): adds the permissions to the "Image Designer" permission role and recomputes the
-- effective permissions (role + extras) of everyone on that role.
UPDATE "PermissionRole" r
SET "permissions" = ARRAY(
  SELECT DISTINCT p FROM unnest(r."permissions" || ARRAY['research.view', 'product.create', 'product.override']::TEXT[]) AS p
), "updatedAt" = NOW()
WHERE r."name" = 'Image Designer';

UPDATE "User" u
SET "permissions" = ARRAY(SELECT DISTINCT p FROM unnest(r."permissions" || COALESCE(u."extraPermissions", ARRAY[]::TEXT[])) AS p)
FROM "PermissionRole" r
WHERE r."id" = u."permissionRoleId" AND r."name" = 'Image Designer';
