import { jsonError } from "@/server/core/api";

const notFound = async () => jsonError("not_found", 404);

export { notFound as DELETE, notFound as GET, notFound as PATCH, notFound as POST, notFound as PUT };
