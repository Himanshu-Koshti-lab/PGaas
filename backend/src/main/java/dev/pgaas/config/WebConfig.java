package dev.pgaas.config;

import java.time.Duration;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.CacheControl;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/**
 * Caching for the built UI. The jar's reproducible build stamps every file 1980-02-01, so
 * Last-Modified cannot tell versions apart and browsers would keep an old index.html for years.
 * Instead: index.html is sent no-cache without Last-Modified (application.yml), so browsers fetch
 * it fresh on every load; it is tiny. The hashed files under /assets are cached for good, since a
 * new build gives them new names. (No ETag filter: wrapping "/" breaks the welcome-page forward.)
 */
@Configuration
public class WebConfig implements WebMvcConfigurer {

    @Override
    public void addResourceHandlers(ResourceHandlerRegistry registry) {
        registry.addResourceHandler("/assets/**")
                .addResourceLocations("classpath:/static/assets/")
                .setCacheControl(CacheControl.maxAge(Duration.ofDays(365)).cachePublic().immutable())
                .setUseLastModified(false);
    }
}
