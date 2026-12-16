import { Module } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { TokenService } from './token.service';
import { UsersModule } from '../users/users.module';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { JwtStrategy } from './jwt.strategy';
import { NotificationsModule } from '../notifications/notifications.module';
import { EnterpriseSsoService } from './sso/enterprise-sso.service';
import { SsoController } from './sso/sso.controller';

@Module({
  imports: [
    UsersModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.register({}),
    NotificationsModule,
  ],
  controllers: [AuthController, SsoController],
  providers: [AuthService, EnterpriseSsoService, TokenService, JwtStrategy],
  exports: [AuthService, EnterpriseSsoService, TokenService],
})
export class AuthModule {}
