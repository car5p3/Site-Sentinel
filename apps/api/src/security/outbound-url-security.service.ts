import { Injectable } from "@nestjs/common";
import {
  assertUrlWithinAuthorizedScope,
  validatePublicHttpUrl,
  validateRedirectTarget,
  type ValidatedUrlTarget,
} from "@sitesentinel/monitoring";

@Injectable()
export class OutboundUrlSecurityService {
  validate(input: string): Promise<ValidatedUrlTarget> {
    return validatePublicHttpUrl(input);
  }

  assertWithinWebsiteScope(rootUrl: string, pageUrl: string): void {
    assertUrlWithinAuthorizedScope(rootUrl, pageUrl);
  }

  validateRedirect(currentUrl: string, location: string, authorizedRootUrl: string): Promise<ValidatedUrlTarget> {
    return validateRedirectTarget(currentUrl, location, authorizedRootUrl);
  }
}
