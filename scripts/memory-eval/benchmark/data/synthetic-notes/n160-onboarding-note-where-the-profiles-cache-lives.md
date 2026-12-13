# Onboarding Note: Where the profiles Cache Lives

Welcome to the team! One thing that trips up almost every new joiner is local service setup, so here is a quick heads-up. The profiles listens on port 6379, which means your local config and any Docker compose overrides must point there or requests will quietly fail. Priya mentioned this during last month's retro after two newcomers lost an afternoon chasing a connection timeout, so please double-check your environment file before asking for help.
