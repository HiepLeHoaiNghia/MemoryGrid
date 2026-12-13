# Decision record: coupons port assignment

Decision: coupons listens on port 3000 in all shared environments, and service configs should reference that value directly instead of relying on an environment-specific override. Context: during last week's platform sync, Marta pointed out that two teams had been guessing the port and ended up with broken health checks. Fixing it in one place removes the ambiguity. Any future change must be proposed in this log first, so dependent services can update their configs together.
