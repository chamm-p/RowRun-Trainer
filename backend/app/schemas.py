import uuid

from pydantic import BaseModel, Field

from app.models import User


class UserOut(BaseModel):
    id: uuid.UUID
    username: str
    full_name: str | None
    email: str | None
    role: str
    auth_method: str

    @classmethod
    def of(cls, u: User) -> "UserOut":
        return cls(
            id=u.id,
            username=u.username,
            full_name=u.full_name,
            email=u.email,
            role=u.role,
            auth_method=u.auth_method,
        )


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    expires_in: int
    user: UserOut


class LoginRequest(BaseModel):
    username: str
    password: str


class SetupRequest(BaseModel):
    username: str = Field(min_length=3, max_length=100)
    password: str = Field(min_length=8, max_length=200)


class RefreshRequest(BaseModel):
    refresh_token: str


class OidcTokenRequest(BaseModel):
    code: str
    state: str
