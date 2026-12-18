from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    DATABASE_URL: str = "postgresql+asyncpg://cabinet:cabinet@db:5432/cabinet"
    PUBLIC_URL: str = "https://test-cab.cors-fox.cc"
    TEST_MODE: bool = True  # in test mode Remnawave writes are allowed only for users with allow_remnawave_writes

    BOT_TOKEN: str = ""
    ADMIN_IDS: str = ""

    REMNAWAVE_API_URL: str = ""
    REMNAWAVE_API_KEY: str = ""

    PLATEGA_MERCHANT_ID: str = ""
    PLATEGA_SECRET: str = ""

    OAUTH_GOOGLE_CLIENT_ID: str = ""
    OAUTH_GOOGLE_CLIENT_SECRET: str = ""

    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = ""
    SMTP_FROM_NAME: str = "Cors.Connect"

    JWT_SECRET: str = "change-me"

    # while both cabinets are alive: callbacks for payments we don't know are passed on to Bedolaga
    LEGACY_WEBHOOK_URL: str = ""
    NODE_LOAD_URL: str = "http://node-load:8080/stats/nodes"

    @property
    def admin_ids(self) -> list[int]:
        return [int(x) for x in self.ADMIN_IDS.replace(" ", "").split(",") if x]


settings = Settings()
