import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { RazorpaySignatureService } from './razorpay-signature.service';

@Injectable()
export class RazorpayWebhookGuard implements CanActivate {
  private readonly logger = new Logger(RazorpayWebhookGuard.name);

  constructor(
    @Optional() private readonly signatureService?: RazorpaySignatureService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    if (!this.signatureService) {
      throw new UnauthorizedException('Razorpay signature service unavailable');
    }
    const request = context
      .switchToHttp()
      .getRequest<Request & { rawBody?: Buffer }>();
    const rawHeader = request.headers['x-razorpay-signature'];
    const sigHeader = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    const rawPayload =
      request.rawBody ??
      (typeof request.body === 'string'
        ? request.body
        : JSON.stringify(request.body ?? {}));

    this.signatureService.verifyWebhookSignature(rawPayload, sigHeader);
    this.logger.debug('[WEBHOOK] Razorpay signature verified');
    return true;
  }
}
