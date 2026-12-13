# Onboarding Note: Local Installer Port

Welcome to the team! One small detail that trips up almost every new joiner during their first week: the installer listens on port 9000. When you set up your local environment, make sure nothing else is already bound to that port, or the setup script will fail with a confusing timeout instead of a clear error. Priya mentioned this during last month's retro, after two people lost an afternoon debugging it. If you hit trouble, stop any stray services first, then rerun the installer and ask in the team channel.
